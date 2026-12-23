/**
 * Demand/Supply zone (DBR · RBR · RBD · DBD) trading backtest — the reader's
 * specification, run on 5 sectors × 10 US stocks, daily bars.
 *
 *   node --import=tsx scripts/ds-zone-backtest.ts --cache <dir> [--out <dir>]
 *
 * ENGINE (as specified)
 *   Base = 1–5 candles with body ≤ 50% of range and range ≤ 1.2 ATR(14); leg-in
 *   and leg-out = exciting candles (body ≥ 70% of range and ≥ 1.5 ATR). Demand:
 *   proximal = highest body top of the base, distal = lowest low; supply mirrors.
 *   A zone detected on the close of bar t is usable from t+1. Limit entry at the
 *   proximal or the 50% line; no entry if the bar opens beyond the distal; SL =
 *   distal ∓ 0.25 ATR; TP = 2R, 3R or the nearest opposing zone (min RR 2).
 *   SL and TP in the same bar → loss. An open through the SL exits at the open.
 *   Risk 1% of equity per trade, fee 0.10% of notional round trip.
 *
 * DEFECTS IN THE SUPPLIED SAMPLE, FIXED HERE (`strict`), and measured by also
 * running the sample's behaviour (`as-given`):
 *   1. The stop was never checked on the fill bar. A bar that trades through the
 *      entry and on through the stop is a certain loss (any path from the open to
 *      the low crosses the limit first) — the sample let it live.
 *   2. Expectancy was computed from gross R while PnL was net. Here R is net:
 *      rNet = rGross − fee / (risk as a fraction of price).
 *   3. Sector/overall figures summed independent per-ticker accounts in ticker
 *      order, so drawdown and net % were not a portfolio. Here one shared account
 *      per sector is marked to market daily in time order.
 *   4. Zones broken (close beyond distal) while a position was open stayed
 *      active and could become targets or entries later. Here they are retired.
 *   Kept conservative as specified: the fill price is the limit even when the
 *   bar opens through it (a real limit would fill at the better open).
 *
 * HONESTY CONTROLS
 *   - Time split: the configuration is chosen on entries before 2022-01-01 and
 *     judged on entries from 2022 on. The rule is fixed before any result:
 *     highest training net expectancy.
 *   - Null: for every trade, 3 random bars of the same stock and period, same
 *     side, entry at that bar's open, the same stop distance in ATR and the same
 *     RR. If zones carry information, zone trades beat this; if not, the result
 *     is the bracket geometry plus costs.
 *   - Block bootstrap over (stock × month) for every confidence interval.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadBars, TEST_FROM, type Bar } from './sr-zone-backtest';

export const SECTOR_UNIVERSE: Record<string, string[]> = {
  TECH_SEMI: ['NVDA', 'AAPL', 'MSFT', 'AVGO', 'AMD', 'TSM', 'ASML', 'MU', 'AMAT', 'QCOM'],
  FINANCIALS: ['JPM', 'BAC', 'GS', 'MS', 'WFC', 'C', 'V', 'MA', 'BLK', 'SCHW'],
  HEALTHCARE: ['LLY', 'UNH', 'JNJ', 'ABBV', 'MRK', 'TMO', 'ISRG', 'AMGN', 'PFE', 'NVO'],
  CONSUMER: ['AMZN', 'TSLA', 'HD', 'COST', 'WMT', 'MCD', 'NKE', 'SBUX', 'TGT', 'LOW'],
  ENERGY_IND: ['XOM', 'CVX', 'COP', 'SLB', 'CAT', 'DE', 'BA', 'GE', 'RTX', 'UNP'],
};

type Pattern = 'DBR' | 'RBR' | 'RBD' | 'DBD';
type EntryMode = 'PROXIMAL' | 'MID_ZONE';
type TpMode = 'FIXED_RR_2' | 'FIXED_RR_3' | 'OPPOSING_ZONE';
type ExitReason = 'HIT_TP' | 'HIT_SL' | 'GAP_SL' | 'ENTRY_BAR_SL' | 'END_OF_DATA';

export interface EngineConfig {
  entryMode: EntryMode;
  tpMode: TpMode;
  slAtrBuffer: number;
  minRr: number;
  /** Minimum body of the leg-in and leg-out candles, in ATR. Spec: 1.5. */
  excitingAtr: number;
  /** true = defects 1 and 4 fixed; false = the supplied sample's behaviour. */
  strict: boolean;
}

interface Zone {
  type: 'DEMAND' | 'SUPPLY';
  pattern: Pattern;
  createdAt: number;
  proximal: number;
  distal: number;
  atr: number;
  active: boolean;
}

export interface SimTrade {
  ticker: string;
  sector: string;
  pattern: Pattern;
  side: 1 | -1;
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entry: number;
  sl: number;
  tp: number;
  exit: number;
  reason: ExitReason;
  rGross: number;
  /** |entry − sl| / entry. */
  riskPct: number;
  rr: number;
  /** |entry − sl| in ATR at the bar before entry (for the null). */
  riskAtr: number;
}

export const FEE = 0.001;
const RISK_PER_TRADE = 0.01;
const CAPITAL = 1_000;

/** The specification's ATR: simple mean of true range (partial at the start). */
function calculateAtr(bars: Bar[], period = 14): number[] {
  const tr = bars.map((bar, index) => index === 0
    ? bar.high - bar.low
    : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[index - 1].close), Math.abs(bar.low - bars[index - 1].close)));
  const atr = new Array<number>(bars.length).fill(0);
  let sum = 0;
  for (let index = 0; index < bars.length; index += 1) {
    sum += tr[index];
    if (index >= period) sum -= tr[index - period];
    atr[index] = index >= period - 1 ? sum / period : sum / (index + 1);
  }
  return atr;
}

const isBasing = (bar: Bar, atr: number) => {
  const range = Math.max(bar.high - bar.low, 0.0001);
  return Math.abs(bar.close - bar.open) <= 0.5 * range && range <= 1.2 * atr;
};

const isExciting = (bar: Bar, atr: number, minBodyAtr: number): 'ERC' | 'EDC' | null => {
  const range = Math.max(bar.high - bar.low, 0.0001);
  const body = Math.abs(bar.close - bar.open);
  if (body >= 0.7 * range && body >= minBodyAtr * atr) return bar.close > bar.open ? 'ERC' : 'EDC';
  return null;
};

/** The specification's zone detector, verbatim in behaviour. Uses bars ≤ i only. */
function detectZone(bars: Bar[], atr: number[], i: number, minBodyAtr: number): Zone | null {
  const legOut = isExciting(bars[i], atr[i], minBodyAtr);
  if (!legOut) return null;
  const baseEnd = i - 1;
  let baseStart = baseEnd;
  while (baseStart > 14 && baseEnd - baseStart < 5 && isBasing(bars[baseStart], atr[baseStart])) baseStart -= 1;
  const legInIndex = baseStart;
  const actualBaseStart = baseStart + 1;
  if (actualBaseStart > baseEnd || legInIndex < 14) return null;
  const legIn = isExciting(bars[legInIndex], atr[legInIndex], minBodyAtr);
  if (!legIn) return null;
  const base = bars.slice(actualBaseStart, baseEnd + 1);
  const isDemand = legOut === 'ERC';
  const pattern: Pattern = isDemand ? (legIn === 'EDC' ? 'DBR' : 'RBR') : (legIn === 'ERC' ? 'RBD' : 'DBD');
  const proximal = isDemand
    ? Math.max(...base.map((bar) => Math.max(bar.open, bar.close)))
    : Math.min(...base.map((bar) => Math.min(bar.open, bar.close)));
  const distal = isDemand ? Math.min(...base.map((bar) => bar.low)) : Math.max(...base.map((bar) => bar.high));
  const height = Math.abs(proximal - distal);
  if (!(height > 0 && height <= 2.5 * atr[i])) return null;
  return { type: isDemand ? 'DEMAND' : 'SUPPLY', pattern, createdAt: i, proximal, distal, atr: atr[i], active: true };
}

export function runTicker(ticker: string, sector: string, bars: Bar[], config: EngineConfig): SimTrade[] {
  const atr = calculateAtr(bars);
  const zones: Zone[] = [];
  const trades: SimTrade[] = [];
  let open: { zone: Zone; entryIndex: number; entry: number; sl: number; tp: number; rr: number } | null = null;

  const close = (index: number, exit: number, reason: ExitReason) => {
    const position = open!;
    const side = position.zone.type === 'DEMAND' ? 1 : -1;
    const risk = Math.abs(position.entry - position.sl);
    trades.push({
      ticker, sector, pattern: position.zone.pattern, side,
      entryIndex: position.entryIndex, exitIndex: index,
      entryTime: bars[position.entryIndex].time, exitTime: bars[index].time,
      entry: position.entry, sl: position.sl, tp: position.tp, exit, reason,
      rGross: (side * (exit - position.entry)) / risk,
      riskPct: risk / position.entry,
      rr: position.rr,
      riskAtr: risk / atr[position.entryIndex - 1],
    });
    open = null;
  };

  const retireBroken = (index: number) => {
    const bar = bars[index];
    for (const zone of zones) {
      if (!zone.active || zone.createdAt >= index) continue;
      if (zone.type === 'DEMAND' ? bar.close < zone.distal : bar.close > zone.distal) zone.active = false;
    }
  };

  for (let i = 20; i < bars.length; i += 1) {
    const bar = bars[i];
    const fresh = detectZone(bars, atr, i, config.excitingAtr);
    if (fresh) zones.push(fresh);

    if (open) {
      const position = open as NonNullable<typeof open>;
      const isLong = position.zone.type === 'DEMAND';
      if (isLong ? bar.open <= position.sl : bar.open >= position.sl) {
        close(i, bar.open, 'GAP_SL');
      } else {
        const hitSl = isLong ? bar.low <= position.sl : bar.high >= position.sl;
        const hitTp = isLong ? bar.high >= position.tp : bar.low <= position.tp;
        if (hitSl) close(i, position.sl, 'HIT_SL');
        else if (hitTp) close(i, position.tp, 'HIT_TP');
      }
      if (config.strict) retireBroken(i);
      continue;
    }

    for (const zone of zones) {
      if (!zone.active || zone.createdAt >= i) continue;
      const isLong = zone.type === 'DEMAND';
      const entry = config.entryMode === 'PROXIMAL' ? zone.proximal : zone.proximal + (zone.distal - zone.proximal) * 0.5;
      const buffer = config.slAtrBuffer * zone.atr;
      const sl = isLong ? zone.distal - buffer : zone.distal + buffer;
      const risk = Math.abs(entry - sl);
      if (risk <= 0) { zone.active = false; continue; }
      if (isLong ? bar.open <= zone.distal : bar.open >= zone.distal) { zone.active = false; continue; }
      const filled = isLong ? bar.low <= entry : bar.high >= entry;
      if (!filled) continue;

      let tp: number;
      if (config.tpMode === 'FIXED_RR_2') tp = entry + (isLong ? 2 : -2) * risk;
      else if (config.tpMode === 'FIXED_RR_3') tp = entry + (isLong ? 3 : -3) * risk;
      else {
        const opposing = zones
          .filter((other) => other.active && other.type !== zone.type && other.createdAt < i)
          .filter((other) => (isLong ? other.proximal > entry : other.proximal < entry))
          .sort((a, b) => (isLong ? a.proximal - b.proximal : b.proximal - a.proximal))[0];
        tp = opposing ? opposing.proximal : entry + (isLong ? 2.5 : -2.5) * risk;
      }
      const rr = Math.abs(tp - entry) / risk;
      zone.active = false;
      if (rr < config.minRr) continue;

      open = { zone, entryIndex: i, entry, sl, tp, rr };
      // Defect 1: the fill bar can already have reached the stop.
      if (config.strict && (isLong ? bar.low <= sl : bar.high >= sl)) close(i, sl, 'ENTRY_BAR_SL');
      break;
    }
    if (config.strict) retireBroken(i);
  }
  if (open) close(bars.length - 1, bars[bars.length - 1].close, 'END_OF_DATA');
  return trades;
}

export const rNet = (trade: Pick<SimTrade, 'rGross' | 'riskPct'>, fee = FEE) => trade.rGross - fee / trade.riskPct;

// ---------------------------------------------------------------------------
// Null: random entry with the same side, stop distance (ATR) and RR.
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function bracketFromOpen(bars: Bar[], j: number, side: 1 | -1, risk: number, rr: number): { rGross: number; riskPct: number } {
  const entry = bars[j].open;
  const sl = entry - side * risk;
  const tp = entry + side * rr * risk;
  for (let k = j; k < bars.length; k += 1) {
    const bar = bars[k];
    if (k > j && (side > 0 ? bar.open <= sl : bar.open >= sl)) return { rGross: (side * (bar.open - entry)) / risk, riskPct: risk / entry };
    const hitSl = side > 0 ? bar.low <= sl : bar.high >= sl;
    const hitTp = side > 0 ? bar.high >= tp : bar.low <= tp;
    if (hitSl) return { rGross: -1, riskPct: risk / entry };
    if (hitTp) return { rGross: rr, riskPct: risk / entry };
  }
  return { rGross: (side * (bars[bars.length - 1].close - entry)) / risk, riskPct: risk / entry };
}

const NULL_DRAWS = 3;

function nullFor(trade: SimTrade, bars: Bar[], atr: number[], random: () => number): number[] {
  const inTest = trade.entryTime >= TEST_FROM;
  const candidates: number[] = [];
  for (let j = 21; j < bars.length - 1; j += 1) if ((bars[j].time >= TEST_FROM) === inTest) candidates.push(j);
  const out: number[] = [];
  for (let draw = 0; draw < NULL_DRAWS && candidates.length > 0; draw += 1) {
    const j = candidates[Math.floor(random() * candidates.length)];
    const risk = trade.riskAtr * atr[j - 1];
    if (!(risk > 0)) continue;
    out.push(rNet(bracketFromOpen(bars, j, trade.side, risk, trade.rr)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

interface Scored { trade: SimTrade; r: number; nulls: number[] }

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : Number.NaN);
const monthKey = (trade: SimTrade) => `${trade.ticker}:${new Date(trade.entryTime * 1_000).toISOString().slice(0, 7)}`;

function bootstrap(rows: Scored[], statistic: (sample: Scored[]) => number, iterations = 2_000): [number, number] {
  const groups = new Map<string, Scored[]>();
  for (const row of rows) groups.set(monthKey(row.trade), [...(groups.get(monthKey(row.trade)) ?? []), row]);
  const blocks = [...groups.values()];
  const random = mulberry32(7);
  const values: number[] = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sample: Scored[] = [];
    for (let index = 0; index < blocks.length; index += 1) sample.push(...blocks[Math.floor(random() * blocks.length)]);
    values.push(statistic(sample));
  }
  values.sort((a, b) => a - b);
  return [values[Math.floor(iterations * 0.025)], values[Math.floor(iterations * 0.975)]];
}

const expectancy = (sample: Scored[]) => mean(sample.map((row) => row.r));
const nullExpectancy = (sample: Scored[]) => mean(sample.flatMap((row) => row.nulls));
const edge = (sample: Scored[]) => expectancy(sample) - nullExpectancy(sample);

interface Summary {
  n: number; win: number; avgWin: number; avgLoss: number; exp: number; expCi: [number, number];
  pf: number; nullExp: number; edge: number; edgeCi: [number, number]; winsPer10: number; share7: number;
}

function summarize(rows: Scored[]): Summary {
  const r = rows.map((row) => row.r);
  const wins = r.filter((value) => value > 0);
  const losses = r.filter((value) => value <= 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = -losses.reduce((a, b) => a + b, 0);
  const ordered = [...rows].sort((a, b) => a.trade.entryTime - b.trade.entryTime);
  const blocks: number[] = [];
  for (let start = 0; start + 10 <= ordered.length; start += 10) blocks.push(ordered.slice(start, start + 10).filter((row) => row.r > 0).length);
  const sortedBlocks = [...blocks].sort((a, b) => a - b);
  return {
    n: rows.length,
    win: wins.length / Math.max(1, rows.length),
    avgWin: mean(wins), avgLoss: mean(losses),
    exp: expectancy(rows), expCi: rows.length > 20 ? bootstrap(rows, expectancy) : [Number.NaN, Number.NaN],
    pf: grossLoss > 0 ? grossWin / grossLoss : Number.POSITIVE_INFINITY,
    nullExp: nullExpectancy(rows), edge: edge(rows),
    edgeCi: rows.length > 20 ? bootstrap(rows, edge) : [Number.NaN, Number.NaN],
    winsPer10: sortedBlocks.length ? sortedBlocks[Math.floor(sortedBlocks.length / 2)] : Number.NaN,
    share7: blocks.length ? blocks.filter((value) => value >= 7).length / blocks.length : Number.NaN,
  };
}

const f = (value: number, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const sr = (value: number) => `${value >= 0 ? '+' : ''}${f(value)}R`;
const pctf = (value: number, digits = 1) => `${f(value * 100, digits)}%`;
const SUMMARY_HEADER = '| slice | trades | win rate | avg win / avg loss | **expectancy (net R)** [95% CI] | profit factor | random-entry null | **edge vs null** [95% CI] | median wins /10 · share of 10-blocks ≥7 |\n|---|---|---|---|---|---|---|---|---|';
const summaryRow = (label: string, s: Summary) =>
  `| ${label} | ${s.n} | ${pctf(s.win)} | ${sr(s.avgWin)} / ${sr(s.avgLoss)} | **${sr(s.exp)}** [${sr(s.expCi[0])}, ${sr(s.expCi[1])}] | ${f(s.pf)} | ${sr(s.nullExp)} | **${sr(s.edge)}** [${sr(s.edgeCi[0])}, ${sr(s.edgeCi[1])}] | ${f(s.winsPer10, 0)}/10 · ${pctf(s.share7, 0)} |`;

// ---------------------------------------------------------------------------
// Portfolio: one shared account, daily mark-to-market, in time order.
// ---------------------------------------------------------------------------

interface PortfolioResult {
  final: number; cagr: number; maxDd: number; taken: number; skipped: number; win: number; maxLeverage: number;
}

function portfolio(trades: SimTrade[], barsBy: Map<string, Bar[]>, options: { from: number; fee: number; cashCap: boolean }): PortfolioResult {
  const chosen = trades.filter((trade) => trade.entryTime >= options.from);
  const tickers = [...new Set(chosen.map((trade) => trade.ticker))];
  const closeAt = new Map<string, Map<number, number>>();
  const times = new Set<number>();
  for (const ticker of barsBy.keys()) {
    const map = new Map<number, number>();
    for (const bar of barsBy.get(ticker)!) if (bar.time >= options.from) { map.set(bar.time, bar.close); times.add(bar.time); }
    closeAt.set(ticker, map);
  }
  const calendar = [...times].sort((a, b) => a - b);
  const entries = new Map<number, SimTrade[]>();
  for (const trade of chosen) entries.set(trade.entryTime, [...(entries.get(trade.entryTime) ?? []), trade]);
  const lastClose = new Map<string, number>();
  let realized = CAPITAL;
  let markEquity = CAPITAL;
  let peak = CAPITAL;
  let maxDd = 0;
  let maxLeverage = 0;
  let taken = 0;
  let skipped = 0;
  let wins = 0;
  const openPositions: Array<{ trade: SimTrade; shares: number; notional: number }> = [];

  for (const time of calendar) {
    for (const trade of entries.get(time) ?? []) {
      const riskUsd = RISK_PER_TRADE * markEquity;
      let notional = riskUsd / trade.riskPct;
      if (options.cashCap) {
        const exposure = openPositions.reduce((sum, position) => sum + position.notional, 0);
        notional = Math.min(notional, Math.max(0, markEquity - exposure));
      }
      if (!(notional > 0.01)) { skipped += 1; continue; }
      openPositions.push({ trade, shares: notional / trade.entry, notional });
      taken += 1;
    }
    for (let index = openPositions.length - 1; index >= 0; index -= 1) {
      const position = openPositions[index];
      if (position.trade.exitTime !== time) continue;
      const pnl = position.shares * position.trade.side * (position.trade.exit - position.trade.entry) - options.fee * position.notional;
      realized += pnl;
      if (pnl > 0) wins += 1;
      openPositions.splice(index, 1);
    }
    for (const ticker of tickers) {
      const value = closeAt.get(ticker)?.get(time);
      if (value != null) lastClose.set(ticker, value);
    }
    const unrealized = openPositions.reduce((sum, position) =>
      sum + position.shares * position.trade.side * ((lastClose.get(position.trade.ticker) ?? position.trade.entry) - position.trade.entry), 0);
    markEquity = realized + unrealized;
    peak = Math.max(peak, markEquity);
    maxDd = Math.min(maxDd, markEquity / peak - 1);
    const gross = openPositions.reduce((sum, position) => sum + position.notional, 0);
    if (markEquity > 0) maxLeverage = Math.max(maxLeverage, gross / markEquity);
  }
  const years = calendar.length > 1 ? (calendar[calendar.length - 1] - calendar[0]) / (365.25 * 86_400) : 1;
  return {
    final: markEquity,
    cagr: markEquity > 0 ? (markEquity / CAPITAL) ** (1 / years) - 1 : -1,
    maxDd, taken, skipped, win: wins / Math.max(1, taken), maxLeverage,
  };
}

function buyAndHold(tickers: string[], barsBy: Map<string, Bar[]>, from: number): { final: number; maxDd: number } {
  const series = tickers.map((ticker) => barsBy.get(ticker)!.filter((bar) => bar.time >= from));
  const calendar = [...new Set(series.flatMap((bars) => bars.map((bar) => bar.time)))].sort((a, b) => a - b);
  const maps = series.map((bars) => new Map(bars.map((bar) => [bar.time, bar.close])));
  const last = series.map((bars) => bars[0].close);
  let peak = CAPITAL;
  let maxDd = 0;
  let value = CAPITAL;
  for (const time of calendar) {
    maps.forEach((map, index) => { const close = map.get(time); if (close != null) last[index] = close; });
    value = (CAPITAL / series.length) * last.reduce((sum, close, index) => sum + close / series[index][0].close, 0);
    peak = Math.max(peak, value);
    maxDd = Math.min(maxDd, value / peak - 1);
  }
  return { final: value, maxDd };
}

// ---------------------------------------------------------------------------

const CONFIGS: Array<{ label: string; entryMode: EntryMode; tpMode: TpMode }> = [
  { label: 'PROXIMAL + RR2', entryMode: 'PROXIMAL', tpMode: 'FIXED_RR_2' },
  { label: 'PROXIMAL + RR3', entryMode: 'PROXIMAL', tpMode: 'FIXED_RR_3' },
  { label: 'PROXIMAL + OPPOSING', entryMode: 'PROXIMAL', tpMode: 'OPPOSING_ZONE' },
  { label: 'MID_ZONE + RR2', entryMode: 'MID_ZONE', tpMode: 'FIXED_RR_2' },
  { label: 'MID_ZONE + RR3', entryMode: 'MID_ZONE', tpMode: 'FIXED_RR_3' },
  { label: 'MID_ZONE + OPPOSING', entryMode: 'MID_ZONE', tpMode: 'OPPOSING_ZONE' },
];

async function main() {
  const args = process.argv.slice(2);
  const cacheDir = args[args.indexOf('--cache') + 1];
  const outIndex = args.indexOf('--out');
  const outDir = outIndex >= 0 ? args[outIndex + 1] : null;
  if (!cacheDir || args.indexOf('--cache') < 0) throw new Error('usage: --cache <dir> [--out <dir>] [--exciting <ATR>]');
  const excitingIndex = args.indexOf('--exciting');
  const excitingAtr = excitingIndex >= 0 ? Number(args[excitingIndex + 1]) : 1.5;
  await mkdir(cacheDir, { recursive: true });

  const barsBy = new Map<string, Bar[]>();
  const atrBy = new Map<string, number[]>();
  const sectorOf = new Map<string, string>();
  for (const [sector, tickers] of Object.entries(SECTOR_UNIVERSE)) {
    for (const ticker of tickers) {
      const bars = await loadBars(ticker, cacheDir);
      barsBy.set(ticker, bars);
      atrBy.set(ticker, calculateAtr(bars));
      sectorOf.set(ticker, sector);
    }
  }

  const lines: string[] = [];
  const firstDate = Math.min(...[...barsBy.values()].map((bars) => bars[0].time));
  const lastDate = Math.max(...[...barsBy.values()].map((bars) => bars[bars.length - 1].time));
  const iso = (time: number) => new Date(time * 1_000).toISOString().slice(0, 10);
  lines.push('# D/S zone (DBR/RBR/RBD/DBD) trading backtest', '');
  lines.push(`Data: Yahoo daily, split-adjusted, ${iso(firstDate)} → ${iso(lastDate)}; 50 stocks. Training = entries before 2022-01-01; unseen = entries from 2022-01-01. Fee 0.10% round trip; R is net of fees. Leg-in/leg-out body ≥ ${excitingAtr} × ATR${excitingAtr === 1.5 ? ' (as specified)' : ' (SENSITIVITY: the specified 1.5 leaves too few zones to measure)'}.`, '');

  const run = (config: EngineConfig) => {
    const random = mulberry32(42);
    const rows: Scored[] = [];
    for (const [ticker, bars] of barsBy) {
      for (const trade of runTicker(ticker, sectorOf.get(ticker)!, bars, config)) {
        rows.push({ trade, r: rNet(trade), nulls: nullFor(trade, bars, atrBy.get(ticker)!, random) });
      }
    }
    return rows;
  };
  const train = (rows: Scored[]) => rows.filter((row) => row.trade.entryTime < TEST_FROM);
  const test = (rows: Scored[]) => rows.filter((row) => row.trade.entryTime >= TEST_FROM);

  // Step 0 — how much the sample's defects flatter the result.
  lines.push('## Step 0 — supplied sample vs defects fixed (unseen period)', '');
  lines.push('| configuration | as given: trades · win · expectancy (gross R, as the sample reports) | as given, net of fees | fixed: trades · win · expectancy (net R) | fill-bar stop-outs the sample missed |', '|---|---|---|---|---|');
  const strictRuns = new Map<string, Scored[]>();
  for (const config of CONFIGS) {
    const given = test(run({ ...config, slAtrBuffer: 0.25, minRr: 2, excitingAtr, strict: false }));
    const fixedRows = run({ ...config, slAtrBuffer: 0.25, minRr: 2, excitingAtr, strict: true });
    strictRuns.set(config.label, fixedRows);
    const fixedTest = test(fixedRows);
    const gross = mean(given.map((row) => row.trade.rGross));
    lines.push(`| ${config.label} | ${given.length} · ${pctf(given.filter((row) => row.trade.rGross > 0).length / given.length)} · ${sr(gross)} | ${sr(mean(given.map((row) => row.r)))} | ${fixedTest.length} · ${pctf(fixedTest.filter((row) => row.r > 0).length / fixedTest.length)} · ${sr(mean(fixedTest.map((row) => row.r)))} | ${fixedTest.filter((row) => row.trade.reason === 'ENTRY_BAR_SL').length} |`);
  }
  lines.push('');

  // Step 1 — choose on training only.
  lines.push('## Step 1 — choose on TRAINING entries only (rule fixed in advance: highest net expectancy)', '', SUMMARY_HEADER);
  let chosen = CONFIGS[0].label;
  let best = Number.NEGATIVE_INFINITY;
  for (const config of CONFIGS) {
    const s = summarize(train(strictRuns.get(config.label)!));
    lines.push(summaryRow(config.label, s));
    if (s.exp > best) { best = s.exp; chosen = config.label; }
  }
  lines.push('', `Chosen on training data: **${chosen}**`, '');

  // Step 2 — every configuration on unseen entries.
  lines.push('## Step 2 — UNSEEN entries (2022+); only the chosen one counts', '', SUMMARY_HEADER);
  for (const config of CONFIGS) lines.push(summaryRow(config.label === chosen ? `${config.label} (chosen)` : config.label, summarize(test(strictRuns.get(config.label)!))));
  lines.push('');

  // Step 3 — breakdown of the chosen configuration.
  const chosenRows = strictRuns.get(chosen)!;
  const unseen = test(chosenRows);
  lines.push(`## Step 3 — ${chosen}, UNSEEN breakdown`, '', SUMMARY_HEADER);
  for (const sector of Object.keys(SECTOR_UNIVERSE)) lines.push(summaryRow(sector, summarize(unseen.filter((row) => row.trade.sector === sector))));
  for (const pattern of ['DBR', 'RBR', 'RBD', 'DBD'] as const) lines.push(summaryRow(`${pattern} (${pattern === 'DBR' || pattern === 'RBR' ? 'long' : 'short'})`, summarize(unseen.filter((row) => row.trade.pattern === pattern))));
  for (const year of [...new Set(unseen.map((row) => new Date(row.trade.entryTime * 1_000).getUTCFullYear()))].sort()) {
    lines.push(summaryRow(String(year), summarize(unseen.filter((row) => new Date(row.trade.entryTime * 1_000).getUTCFullYear() === year))));
  }
  const reasons = new Map<string, number>();
  for (const row of unseen) reasons.set(row.trade.reason, (reasons.get(row.trade.reason) ?? 0) + 1);
  lines.push('', `Exit reasons: ${[...reasons].map(([reason, count]) => `${reason} ${count}`).join(' · ')}. Median stop distance: ${pctf([...unseen.map((row) => row.trade.riskPct)].sort((a, b) => a - b)[Math.floor(unseen.length / 2)], 2)} of price, so the 0.10% fee alone costs ≈ ${sr(-FEE / [...unseen.map((row) => row.trade.riskPct)].sort((a, b) => a - b)[Math.floor(unseen.length / 2)])} per median trade.`, '');

  // Step 4 — $1,000 accounts.
  lines.push(`## Step 4 — $1,000 account, ${chosen}, unseen period, 1% risk per trade, daily mark-to-market`, '');
  lines.push('| account | trades | win rate | final (spec: no leverage limit) | max DD | peak gross leverage | final (cash account: exposure ≤ equity) | max DD | final at 0.20% fee (cash) | buy & hold final | B&H max DD |', '|---|---|---|---|---|---|---|---|---|---|---|');
  const accounts: Array<[string, string[]]> = [...Object.entries(SECTOR_UNIVERSE), ['ALL 50', Object.values(SECTOR_UNIVERSE).flat()]];
  const chosenTrades = chosenRows.map((row) => row.trade);
  for (const [label, tickers] of accounts) {
    const subset = chosenTrades.filter((trade) => tickers.includes(trade.ticker));
    const subsetBars = new Map(tickers.map((ticker) => [ticker, barsBy.get(ticker)!]));
    const spec = portfolio(subset, subsetBars, { from: TEST_FROM, fee: FEE, cashCap: false });
    const cash = portfolio(subset, subsetBars, { from: TEST_FROM, fee: FEE, cashCap: true });
    const stress = portfolio(subset, subsetBars, { from: TEST_FROM, fee: FEE * 2, cashCap: true });
    const hold = buyAndHold(tickers, subsetBars, TEST_FROM);
    lines.push(`| ${label} | ${spec.taken} | ${pctf(spec.win)} | $${f(spec.final, 0)} (${pctf(spec.cagr)} /yr) | ${pctf(spec.maxDd)} | ${f(spec.maxLeverage, 1)}× | $${f(cash.final, 0)} (${pctf(cash.cagr)} /yr; ${cash.skipped} skipped) | ${pctf(cash.maxDd)} | $${f(stress.final, 0)} | $${f(hold.final, 0)} | ${pctf(hold.maxDd)} |`);
  }
  lines.push('');

  // Verdict — the reader's thresholds plus the null.
  const s = summarize(unseen);
  const sectorsPositive = Object.keys(SECTOR_UNIVERSE).filter((sector) => expectancy(unseen.filter((row) => row.trade.sector === sector)) > 0).length;
  const years = [...new Set(unseen.map((row) => new Date(row.trade.entryTime * 1_000).getUTCFullYear()))];
  const yearsPositive = years.filter((year) => expectancy(unseen.filter((row) => new Date(row.trade.entryTime * 1_000).getUTCFullYear() === year)) > 0).length;
  const verdict: Array<[string, boolean]> = [
    [`C1 expectancy > +0.20R and its 95% CI above 0 (got ${sr(s.exp)} [${sr(s.expCi[0])}, ${sr(s.expCi[1])}])`, s.exp > 0.2 && s.expCi[0] > 0],
    [`C2 profit factor > 1.5 (got ${f(s.pf)})`, s.pf > 1.5],
    [`C3 beats random entry with the same bracket, CI above 0 (edge ${sr(s.edge)} [${sr(s.edgeCi[0])}, ${sr(s.edgeCi[1])}])`, s.edgeCi[0] > 0],
    [`C4 positive in ≥ 4 of 5 sectors (got ${sectorsPositive}/5)`, sectorsPositive >= 4],
    [`C5 positive in ≥ ${Math.ceil(years.length * 0.8)} of ${years.length} years (got ${yearsPositive}/${years.length})`, yearsPositive >= Math.ceil(years.length * 0.8)],
    [`C6 win rate 70–90% (got ${pctf(s.win)})`, s.win >= 0.7 && s.win <= 0.9],
  ];
  lines.push('## Verdict (unseen data, chosen configuration)', '');
  for (const [text, pass] of verdict) lines.push(`- ${pass ? 'PASS' : 'FAIL'} — ${text}`);
  lines.push('', `Configurations compared: ${CONFIGS.length} (choice made on training data only).`);

  const report = lines.join('\n');
  console.log(report);
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, `ds-zone-report-x${excitingAtr}.md`), report);
    await writeFile(join(outDir, `ds-zone-trades-x${excitingAtr}.json`), JSON.stringify(chosenRows.map((row) => ({ ...row.trade, rNet: row.r }))));
  }
}

if (process.argv[1]?.includes('ds-zone-backtest')) {
  main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
