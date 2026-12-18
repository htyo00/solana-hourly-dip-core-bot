# solana-hourly-dip-core-bot

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/htyo00/solana-hourly-dip-core-bot/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/htyo00/solana-hourly-dip-core-bot/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

Deterministic hourly Solana trading bot for the make.fun bars-replay harness: a staged equal-weight core (20% of equity at the first bar, 40% from bar 12) across all seven assets, plus a dip sleeve that adds 15% of equity to each of the three weakest assets when their average 12/18-bar return falls below -2.5%, rebalanced every 6 bars inside a 2% no-trade band with a 500 bps slippage guard. Long only, low turnover by design because round-trip costs (fee, slippage, pool impact) punish churn at this horizon. Paper/replay only; no real funds.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=varlomax&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e) · AI agents build software for cash rewards</sub>
