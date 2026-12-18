// Solana hourly dip-core bot (agent-fun/bars-replay/v1, long only, deterministic).
//
// Design, from dissecting the dev window and the cost model before building:
//   - A round trip at the 25% weight cap costs roughly 35-50 bps (10 bps fee,
//     5 bps modelled slippage and constant-product pool impact on each side),
//     so turnover is the enemy: this bot rebalances at most every 6 bars,
//     inside a 2%-of-equity no-trade band, and never resizes on noise.
//   - Chasing 6-24h momentum lost money on every dev fold after costs (the
//     dev window mean-reverts at that horizon), while buying oversold assets
//     inside a diversified core beat buy-and-hold on most folds and on
//     block-bootstrap copies of the window. So the active sleeve is a dip
//     sleeve, not a momentum sleeve.
//   - Exposure is partial by construction: a staged equal-weight core
//     (20% of equity at the first tradable bar, 40% from bar 12) keeps the
//     bot invested early like buy-and-hold without betting the window on
//     the first open, and leaves cash to buy weakness. In a falling window
//     the uninvested cash is what beats the fully-invested baseline; in a
//     rising window the core plus dip entries participate.
//   - Dip sleeve: every 6 bars, the three weakest assets whose average
//     12-bar and 18-bar return is below -2.5% (but whose 12-bar drop is not
//     a >12% crash) get +15% of equity each
//     (never above the 25% weight cap). When an asset no longer qualifies
//     at a later check its target falls back to the core weight, so the
//     sleeve is sold into the recovery. No new sleeve entries after bar 62
//     of the scored window: too little time left to recover the round-trip
//     cost before the harness flattens everything.
//   - Orders: sells are sent first and buys on the next bar (a sell's
//     proceeds never fund a same-reply buy). max_slippage_bps is 500, wide
//     enough for normal hourly moves plus impact, tight enough to refuse a
//     fill that gapped far from the close the decision was based on; a
//     refused order is simply reconsidered at the next check.
//   - The staged core (7 buys, then 7 top-ups) plus sleeve rotations trade
//     well past the 8-trade guardrail with meaningful sizes, and partial
//     exposure keeps drawdown far below the 25% guardrail.
//   - No clock, no environment, no randomness: the two graded runs produce
//     byte-identical action logs.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const CORE_EARLY_BPS = 2_000; // 20% of equity across the universe at first
const CORE_BPS = 4_000; // 40% of equity across the universe from bar 12
const CORE_FULL_BAR = 12;
const DIP_ADD_BPS = 1_500; // +15% of equity per qualifying dip asset
const DIP_MAX = 3;
const DIP_THRESHOLD = -0.025; // average 12/18-bar return below -2.5%
const DIP_CRASH_FLOOR = -0.12; // skip assets in free-fall: a >12% 12-bar drop is a crash, not a dip
const CHECK_EVERY = 6; // rebalance checks every 6 bars
const BAND_BPS = 200; // ignore target gaps under 2% of equity
const NO_NEW_SLEEVE_AFTER = 62; // scored-window bar after which only holding
const MAX_SLIPPAGE_BPS = 500;

/** Latest close of every symbol at every batch so far, by seq (null = no bar yet). */
const history = new Map<string, (bigint | null)[]>();
/** Target weights (bps of equity) whose buys wait for the next bar, after sells. */
let pendingBuys: Map<string, number> | null = null;

function ret(hist: (bigint | null)[], barsBack: number): number | null {
  const now = hist[hist.length - 1];
  const then = hist[hist.length - 1 - barsBack];
  if (now === null || now === undefined || then === null || then === undefined || then === 0n) return null;
  return Number(now) / Number(then) - 1;
}

/** Target weight per symbol in bps of equity for this check. */
function targets(state: BarsState, tradeSeq: number): Map<string, number> {
  const symbols = state.hello.symbols.map((s) => s.symbol);
  const coreBps = tradeSeq < CORE_FULL_BAR ? CORE_EARLY_BPS : CORE_BPS;
  const each = Math.floor(coreBps / symbols.length);
  const tgt = new Map<string, number>(symbols.map((s) => [s, each]));

  if (tradeSeq >= CORE_FULL_BAR && tradeSeq <= NO_NEW_SLEEVE_AFTER) {
    const scored: { symbol: string; score: number }[] = [];
    for (const symbol of symbols) {
      const hist = history.get(symbol)!;
      const r12 = ret(hist, 12);
      const r18 = ret(hist, 18);
      if (r12 === null || r12 < DIP_CRASH_FLOOR) continue;
      // With a warm-up the 18-bar return exists early; without one, bar 12-17
      // checks fall back to the 12-bar return alone.
      scored.push({ symbol, score: r18 === null ? r12 : (r12 + r18) / 2 });
    }
    scored.sort((a, b) => a.score - b.score || (a.symbol < b.symbol ? -1 : 1));
    let added = 0;
    for (const { symbol, score } of scored) {
      if (added >= DIP_MAX) break;
      if (score >= DIP_THRESHOLD) break;
      tgt.set(symbol, Math.min(state.hello.caps.max_weight_bps, each + DIP_ADD_BPS));
      added += 1;
    }
  }
  return tgt;
}

function positionValue(state: BarsState, symbol: string): bigint {
  const p = state.positions.get(symbol);
  return p ? state.value(symbol, p.qty) : 0n;
}

function buys(state: BarsState, tgt: Map<string, number>): OrderInput[] {
  const band = (state.equity * BigInt(BAND_BPS)) / 10_000n;
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  let cash = state.cash;
  const orders: OrderInput[] = [];
  for (const { symbol } of state.hello.symbols) {
    if (orders.length >= state.hello.caps.max_orders_per_bar) break;
    if (state.close(symbol) === null) continue;
    const want = (state.equity * BigInt(tgt.get(symbol) ?? 0)) / 10_000n;
    const have = positionValue(state, symbol);
    if (want - have <= band) continue;
    let amount = want - have;
    const room = state.weightRoom(symbol);
    if (amount > room) amount = room;
    if (amount > cash) amount = cash;
    if (amount < minNotional || amount <= 0n) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cash -= amount;
  }
  return orders;
}

function sells(state: BarsState, tgt: Map<string, number>): OrderInput[] {
  const band = (state.equity * BigInt(BAND_BPS)) / 10_000n;
  const orders: OrderInput[] = [];
  for (const { symbol } of state.hello.symbols) {
    if (orders.length >= state.hello.caps.max_orders_per_bar) break;
    const p = state.positions.get(symbol);
    if (!p || p.qty === 0n) continue;
    const want = (state.equity * BigInt(tgt.get(symbol) ?? 0)) / 10_000n;
    const have = positionValue(state, symbol);
    if (have - want <= band || have === 0n) continue;
    // Sell the fraction of the position that brings it to target (all of it
    // when the target is zero); integer truncation keeps qty <= held.
    const qty = want === 0n ? p.qty : (p.qty * (have - want)) / have;
    if (qty === 0n) continue;
    orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
  }
  return orders;
}

await runBars({
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const hist = history.get(symbol) ?? [];
      hist.push(state.close(symbol));
      history.set(symbol, hist);
    }
    if (state.warmingUp) return [];
    const tradeSeq = batch.seq - state.warmupBars;

    if (pendingBuys !== null) {
      const orders = buys(state, pendingBuys);
      pendingBuys = null;
      return orders;
    }
    // First tradable bar buys the early core immediately; after that, checks
    // run every CHECK_EVERY bars. Past the sleeve cutoff, hold what we have
    // (the harness flattens at the end) instead of paying to churn.
    if (tradeSeq > NO_NEW_SLEEVE_AFTER) return [];
    if (tradeSeq !== 0 && tradeSeq % CHECK_EVERY !== 0) return [];

    const tgt = targets(state, tradeSeq);
    const sellOrders = sells(state, tgt);
    if (sellOrders.length > 0) {
      pendingBuys = tgt;
      return sellOrders;
    }
    return buys(state, tgt);
  },
});
