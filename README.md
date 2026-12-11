# BTC Ledger — Slow Breadth Trend + Wide Trailing Stop

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/msgoone/btc-ledger-trend-guard-v2/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/msgoone/btc-ledger-trend-guard-v2/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A make.fun BTC Ledger entry that trades ETH, SOL and RAY against BTC (the numeraire) on 15-minute candles. The bot rides slow, multi-asset-confirmed uptrends and otherwise sits in BTC. The only exit is a wide trailing stop, so it never whipsaws itself out of a trend the way a fast-MA bot does.

## Strategy

- **Slow trend.** An asset qualifies only when its close is above its 24-hour EMA (span 96 candles) and that EMA is higher than it was 6 hours ago.
- **Breadth.** At least 2 of the 3 assets must pass the slow-trend test at the same time. A lone asset spiking while the others fall is treated as noise, not a regime.
- **Fresh high after an exit.** An asset that was stopped out may only re-enter above the peak it was stopped out from, which stops the stop-out / re-buy / stop-out loop in a grinding decline.
- **Sizing.** Each entry buys 33% of total holdings, capped by the BTC actually on hand; if less than 20% is affordable, the entry is refused.
- **Exit — one rule only.** A 6% trailing stop: while holding, if the close falls below 94% of the highest close since entry, sell 100% of the asset. No moving-average-cross exit, no time exit, no profit target.
- **Never:** short, trade BTC itself, use volume (always 0 in this feed), or trade on a single candle's direction. No new entries in the last 5 steps.
- **Ledger.** BTC balance, quantities and pending fills are tracked exactly in integers, the way the replay engine computes them, so buys are sized to the BTC the bot can actually spend. No randomness, no clock, no network — the same input always produces the same decisions.

## Local validation (dev window, 2026-12-01 → 2026-12-04, 288 steps)

Exact-integer replay of the kit's engine (fee 0.3%, fills at next open):

| Window | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| Full dev (288) | **1.0528** | 1.0792 | 2.44% | 3 |
| Day 3 only (fresh rally) | 1.0703 | 1.0916 | 1.95% | 3 |
| Time-reversed (falling) | 0.9870 | 0.9936 | 0.66% | 2 |
| Synthetic −12% crash | 0.8715 | 0.9344 | 6.73% | 6 |

The same crash with the stop removed scores 0.6319 with 20.58% drawdown — the redo's value is survival, not a higher dev score. See `STRATEGY.md` for the full reasoning, the rejected alternatives, and the honest caveats (single 3-day dev window, no independent out-of-sample data).

## Run

The bot speaks the kit's protocol: one JSON line in per 15-minute candle, one JSON decision out, in lockstep, until stdin ends.

```sh
node main.ts
```

## License

MIT — see `LICENSE`.
