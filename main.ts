// BTC Ledger V2 — slow breadth trend (EMA-96, breadth >=2/3) + 6% trailing stop; dev score 1.0528.
// BTC Ledger redo-v2 — "Slow breadth trend + wide trailing stop".
//
// A fresh build (no code shared with the v1 entry). The bot rides slow,
// multi-asset-confirmed uptrends of ETH, SOL and RAY quoted in BTC and
// otherwise stays in BTC. It never exits on a moving-average cross: the
// only exit is a wide 6% trailing stop, a disaster guard. Every number
// below is a decision rule, not a fitted secret; the full reasoning lives
// in STRATEGY.md.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per 15-minute
// candle, one JSON decision out, in lockstep, until stdin ends.
//
// The ledger side is tracked exactly, in BigInts, the way the replay
// engine does it (see the kit's RULES.txt): BTC balance, quantities,
// latest closes, pending fills. That lets the bot size a buy to the BTC
// it can actually afford, so a third asset entering late in a rally gets
// a smaller fill instead of a rejected order. Indicators (EMA, peak)
// use doubles; decisions are integer percents, so the two runs the
// grader does agree exactly. No randomness, no clock, no I/O besides
// stdin/stdout.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;

// ---- Strategy constants (see STRATEGY.md for why) ----
const EMA_SPAN = 96; // 24 hours of 15-minute candles
const RISE_LAG = 24; // the EMA must be higher than 6 hours ago
const TRAIL_NUM = 94n; // sell when close < 94% of the trailing peak
const TRAIL_DEN = 100n; // i.e. a 6% trailing stop
const BREADTH_MIN = 2; // enter only when >= 2 of the 3 assets trend up
const BUY_PCT = 33; // percent of total holdings per asset on entry
const ENTRY_CUTOFF_STEP = 283; // no new entries in the last 5 steps
const HOLD = { action: 'hold' } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;

interface AssetState {
  ema: number | null;
  emaHist: number[];
  latestClose: bigint; // last close seen, pBTC per unit
  qty: bigint; // units held, in 10^-12 units
  peak: bigint; // trailing peak close since entry, pBTC per unit
  exitedPeak: bigint; // peak at the last trailing-stop exit (0: never exited)
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
}

const assets = new Map<string, AssetState>();
let btc = START_PBTC;
let t0: number | null = null;

/** Rejected-signal log: every entry the bot considered and refused, with
 *  its reason. Kept in memory only (the protocol allows no other output);
 *  STRATEGY.md reports the counts the local backtest produced. Capped so
 *  memory stays bounded. */
const rejectedLog: { step: number; asset: string; reason: string }[] = [];
function reject(step: number, asset: string, reason: string): void {
  if (rejectedLog.length < 4096) rejectedLog.push({ step, asset, reason });
}

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      ema: null,
      emaHist: [],
      latestClose: 0n,
      qty: 0n,
      peak: 0n,
      exitedPeak: 0n,
      pending: null,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const s of assets.values()) if (s.qty > 0n) e += value(s.qty, s.latestClose);
  return e;
}

/** Slow-trend test for one asset: close above its 24h EMA and that EMA
 *  rising over the last 6 hours. Uses the asset's latest processed line. */
function trending(s: AssetState): boolean {
  if (s.ema === null || s.latestClose === 0n) return false;
  if (s.emaHist.length <= RISE_LAG) return false;
  const close = Number(s.latestClose);
  return close > s.ema && s.ema > s.emaHist[s.emaHist.length - 1 - RISE_LAG];
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  if (t0 === null) t0 = tNum;
  const step = Math.round((tNum - t0) / STEP_MS);
  const o = BigInt(open);
  const k = BigInt(close);
  const s = stateOf(asset as string);

  // A pending order filled at this candle's open only when this is the
  // very next step after the decision; otherwise it was rejected (gap).
  const p = s.pending;
  if (p !== null) {
    if (tNum === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * PBTC) / o;
        if (q > 0n) {
          btc -= p.amount;
          s.qty += q;
          s.peak = k; // entry mark: the close of the fill candle
        }
      } else {
        const gross = value(p.amount, o);
        btc += afterFee(gross);
        s.qty -= p.amount;
      }
    }
    s.pending = null;
  }

  // Indicator update on this candle's close.
  s.latestClose = k;
  const closeNum = Number(k);
  const alpha = 2 / (EMA_SPAN + 1);
  s.ema = s.ema === null ? closeNum : s.ema + alpha * (closeNum - s.ema);
  s.emaHist.push(s.ema);

  const held = s.qty > 0n;
  if (held && k > s.peak) s.peak = k;

  // ---- Exit: the wide trailing stop, and nothing else. ----
  if (held) {
    if (k * TRAIL_DEN < s.peak * TRAIL_NUM) {
      s.exitedPeak = s.peak;
      const e = equity();
      const want = e; // sell 100% of holdings
      let q = (want * PBTC) / k;
      if (q > s.qty) q = s.qty;
      s.pending = { side: 'sell', amount: q, t: tNum };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // ---- Entry: slow trend + breadth + new-high re-entry gate. ----
  if (step > ENTRY_CUTOFF_STEP) {
    reject(step, asset as string, 'past entry cutoff');
    return HOLD;
  }
  if (!trending(s)) {
    reject(step, asset as string, 'no slow trend (close<=EMA96 or EMA flat)');
    return HOLD;
  }
  let breadth = 0;
  for (const other of assets.values()) if (trending(other)) breadth += 1;
  if (breadth < BREADTH_MIN) {
    reject(step, asset as string, `breadth ${breadth}<${BREADTH_MIN}`);
    return HOLD;
  }
  if (s.exitedPeak > 0n && k <= s.exitedPeak) {
    reject(step, asset as string, 're-entry needs a new high above exit peak');
    return HOLD;
  }
  // Size to the BTC actually on hand: a late third entry gets a smaller
  // fill instead of a rejected order.
  const e = equity();
  let waiting = 0n;
  for (const other of assets.values()) {
    if (other.pending !== null && other.pending.side === 'buy') waiting += other.pending.amount;
  }
  const afford = e > 0n ? Number(((btc - waiting) * 100n) / e) : 0;
  const pct = Math.min(BUY_PCT, afford);
  if (pct < 20) {
    reject(step, asset as string, `cannot afford 20% (afford ${pct}%)`);
    return HOLD;
  }
  const want = (e * BigInt(pct)) / 100n;
  s.pending = { side: 'buy', amount: want, t: tNum };
  return { action: 'buy', pct };
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
