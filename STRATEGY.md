# BTC Ledger redo-v2 — Slow breadth trend + wide trailing stop

## Idea in one sentence

Ride slow, multi-asset-confirmed uptrends of ETH, SOL and RAY against BTC,
otherwise sit in BTC; the only exit is a wide 6% trailing stop, so the bot
never whipsaws itself out of a trend the way a fast-MA bot does.

## Why this, and not the v1 approach

The v1 entry (MA(4)/MA(12) confirmed trend + 5% drawdown guard) scored
0.9781 BTC final, 4.34% drawdown, score 0.9356 on the dev window — below
buy-and-hold (1.0000). A 4-candle average on 15-minute bars reacts to
noise: it enters chop, exits on every pullback, and pays the 0.3% fee
both ways each time. This build does the opposite on every axis:
slow signal, confirmed by breadth, one exit only, and that exit is wide.

## Rules

**State.** Per asset: a 24-hour EMA (span 96 candles, seeded at the first
close), the EMA history, the latest close, the position, the trailing
peak since entry, and the peak at the last stop-out. Ledger state (BTC
balance, quantities, pending fills) is tracked exactly, in integers,
the way the replay engine computes it, so the bot always knows its total
holdings E and the BTC it can actually spend.

**Entry — all four must hold on the asset's line:**

1. **Slow trend.** Close above the 24h EMA **and** that EMA higher than
   it was 6 hours (24 candles) ago. A flat or falling EMA is not a trend.
2. **Breadth.** At least 2 of the 3 assets pass the slow-trend test at
   the same time. A lone asset spiking while the other two fall is
   treated as noise, not a regime.
3. **Fresh high after an exit.** If the asset was stopped out before, it
   may only re-enter above the peak it was stopped out from. This stops
   the classic stop-out / re-buy / stop-out loop in a grinding decline.
4. **Affordability.** Buy 33% of total holdings, capped by the BTC
   actually on hand (minus buys already waiting to fill). If less than
   20% is affordable, the entry is refused. A third asset entering late
   in a rally therefore gets a smaller fill instead of a rejected order.

No new entries after step 283 (the last 5 steps): a fill there would
pay two fees for almost no exposure.

**Exit — exactly one rule:**

- **6% trailing stop.** While holding, the peak is the highest close
  since entry. If the close falls below 94% of that peak, sell 100% of
  the asset. There is no moving-average-cross exit, no time exit, no
  profit target. A 6% band is wide enough to survive the normal
  pullbacks inside a trend (a 4% band was tested: it sold the mid-rally
  pullback and scored worse) and tight enough to cut a real crash to
  about a 6–7% drawdown instead of 20%+.

**What the bot never does:** short, trade BTC itself (it is the
numeraire), use volume (always 0 in this feed), use high/low for
decisions (information only), or trade on a single candle's direction.

**No-trade log.** Every entry the bot considers and refuses is recorded
in memory with its reason (`no slow trend`, `breadth 1<2`, `re-entry
needs a new high`, `cannot afford 20%`, `past entry cutoff`). The
protocol allows no other output, so the log is not printed; the local
backtest of this exact logic on the dev window refused 352 signals
(311 no slow trend, 41 breadth below 2) and took 3 trades.

## Local validation (dev window, 2026-12-01 → 2026-12-04, 288 steps)

Exact-integer replay of the kit's engine (fee 0.3%, fills at next open):

| Window | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| Full dev (288) | **1.0528** | 1.0792 | 2.44% | 3 |
| Day 1 only | 0.9940 | 0.9975 | 0.35% | 1 |
| Day 2 only | 0.9621 | 0.9831 | 2.13% | 3 |
| Days 1–2 | 0.9619 | 0.9817 | 2.02% | 3 |
| Day 3 only (fresh rally) | 1.0703 | 1.0916 | 1.95% | 3 |
| Time-reversed (falling) | 0.9870 | 0.9936 | 0.66% | 2 |
| Synthetic −12% crash | 0.8715 | 0.9344 | 6.73% | 6 (3 buys + 3 stops) |
| Same crash, stop removed | 0.6319 | 0.7957 | 20.58% | 3 |

Reference points on the same data: buy-and-hold split 34/33/33 scores
1.0552 (DD 2.45%) on the full window but 0.8199 on the reversed window;
buy-and-hold ETH alone scores 1.0689 on the full window. The dev
window's gain is a BTC-weakness event (BTC −10.58% in USD on day 3
while the alts fell ~2%), so the edge here is "be long alts when BTC
breaks down", with the trend filter keeping the bot out when BTC is
strong instead.

## What was tried and rejected

- **EMA 48 / 144 / 192, rise lags 12 / 48:** full-window scores
  1.048–1.054, no material gain over EMA 96 / lag 24; slower spans
  enter the rally too late on a cold start.
- **Breakout entries (new 6h/12h/24h high):** +0.004 on the full
  window, −0.013 on flat day 1, worse on the reversed window. Speed
  is not worth the chop entries.
- **Entry margin (close > EMA × 1.002–1.01) and confirmation counts
  (4–12 steps):** lower full-window score, no reliable improvement in
  chop windows; day-2 losses are drift, not filterable noise.
- **Volatility-sized positions:** DD 1.8% instead of 2.4% but full
  score 1.0451 instead of 1.0528 — it underweights the most volatile
  asset, which was also the best performer here. Dropped.
- **Trailing stop 4%:** fires inside the rally's pullback, 5 trades,
  score 1.0377. **8%:** identical to 6% on dev, weaker crash guard.
- **Breadth 3 (all assets):** never trades on the reversed window —
  0 trades means no prize eligibility in a falling final window.
  Breadth 2 keeps at least one trade in every tested regime.

## Determinism and limits

No randomness, no clock, no network, no file or environment reads. The
same input always produces the same decisions, so the grader's two runs
agree. Per-line work is O(1) with O(288) stored numbers; runtime is far
inside the 300 s wall budget.

## Honest caveats

- The dev set is a single 3-day window; there is no independent
  out-of-sample data. The sub-window, reversed-window and synthetic-crash
  checks above are the available validation, not a guarantee about the
  final window (2026-12-11 → 2026-12-14).
- The strategy is long-only in alts vs BTC. If BTC outperforms all
  three assets for the whole final window, the bot will sit mostly in
  BTC, score near 0.99, and not place — that is the intended behaviour,
  not a bug: the alternative (forcing exposure) loses far more in that
  regime.
- The 1.0528 dev score is close to plain buy-and-hold (1.0552). The
  redo's value is not a higher dev score but survival: it keeps ~0.99
  where buy-and-hold keeps 0.82 when the window falls, and it cuts a
  crash to ~7% drawdown instead of ~21%.
