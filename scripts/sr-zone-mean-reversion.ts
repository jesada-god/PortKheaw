/**
 * Long-only pullback mean reversion at Demand zones, tested as a $1,000 account.
 *
 * Goal under test: 7–9 winning trades out of every 10 AND a net profit after
 * costs, on data the rules were never fitted to. A high win rate alone is not a
 * pass — it is trivial to buy with a far stop and a near target and still lose.
 *
 * ── Information and execution (no look-ahead) ──────────────────────────────
 *   Signal at the close of day t from bars ≤ t (zones: the engine on the 252 bars
 *   ending at t). Entry at the OPEN of t+1 (market-on-open, no limit-order
 *   adverse selection). Every exit is decided on a known close and executed at
 *   the next open: close > SMA(5) → take the bounce; close < stop level →
 *   disaster exit; 10 bars held → time exit. Gaps are taken at the open price.
 *   Costs: 5 bps slippage per side; a $1-per-order commission stress is reported
 *   separately because at $200 positions it is 0.5% per side.
 *
 * ── Variants (declared before the first run; chosen on the training split) ──
 *   V1 ZONE      close > SMA200, today's low entered the nearest demand zone
 *                (or price closed inside a demand-origin zone) and the close held
 *                above the zone bottom; stop = zone bottom − 1 ATR (on close).
 *   V2 ZONE+RSI  V1 and RSI(2) < 10.
 *   V3 RSI       close > SMA200 and RSI(2) < 10 (no zone) — tells whether the
 *                zone adds anything to the well-known short-term reversal effect;
 *                stop = entry − 2.5 ATR (on close).
 *   V4 ZONE+RSI+ V2 with RSI(2) < 5.
 *   Round 2, declared only after round 1 found no variant at ≥ 70% wins:
 *   V2P / V3P   V2 / V3 entries, but the bounce exit is the first close above the
 *               cost-adjusted entry price (stop and time exit unchanged).
 *
 * ── Splits ──────────────────────────────────────────────────────────────────
 *   Choose: tune tickers × pre-2022 (signal level). Validate once: holdout
 *   tickers × 2022+ (signal level). Then the account test: each sector's 10
 *   stocks as one $1,000 account over 2022+ (unseen time), 5 slots × 20%.
 *
 *   node --import=tsx scripts/sr-zone-mean-reversion.ts --cache <dir>
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classifySupplyDemandZones, detectSupplyDemandZones } from '@/src/lib/analytics/supply-demand';
import { TEST_FROM, UNIVERSE, atrSeriesFull, loadUniverse, rsiSeries, type Bar } from './sr-zone-backtest';

export const MR = {
  window: 252,
  maxHold: 10,
  slippageBps: 5,
  stressCommission: 1,
  startingCapital: 1_000,
  slots: 5,
  zoneStopAtr: 1,
  rsiStopAtr: 2.5,
} as const;

type Variant = 'V1' | 'V2' | 'V3' | 'V4' | 'V2P' | 'V3P';
const VARIANTS: Variant[] = ['V1', 'V2', 'V3', 'V4', 'V2P', 'V3P'];
/** Round 2 (declared after round 1 failed): same entries, exit on the first close above the cost-adjusted entry. */
const profitExit = (variant: Variant) => variant.endsWith('P');
const baseOf = (variant: Variant): 'V1' | 'V2' | 'V3' | 'V4' => variant.replace('P', '') as 'V1' | 'V2' | 'V3' | 'V4';

interface Series {
  symbol: string;
  sector: string;
  tickerSplit: 'tune' | 'holdout';
  bars: Bar[];
  sma5: number[];
  sma200: number[];
  rsi2: number[];
  atr: number[];
  zoneLow: number[];
  zoneHigh: number[];
}

export function sma(values: readonly number[], period: number): number[] {
  const out = Array<number>(values.length).fill(Number.NaN);
  let sum = 0;
  values.forEach((value, index) => {
    sum += value;
    if (index >= period) sum -= values[index - period];
    if (index >= period - 1) out[index] = sum / period;
  });
  return out;
}

/** Nearest demand-origin zone at or below the close of t, from bars ≤ t. Cached per symbol. */
export async function zoneArrays(symbol: string, bars: readonly Bar[], cacheDir: string): Promise<{ low: number[]; high: number[] }> {
  const file = join(cacheDir, `${symbol}.zones.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8')) as { low: number[]; high: number[] };
  const low = Array<number>(bars.length).fill(Number.NaN);
  const high = Array<number>(bars.length).fill(Number.NaN);
  for (let t = MR.window - 1; t < bars.length; t += 1) {
    const detection = detectSupplyDemandZones(bars.slice(t - MR.window + 1, t + 1));
    const result = classifySupplyDemandZones(detection, bars[t].close);
    if (result.status !== 'available') continue;
    const zone = result.active && result.active.origin === 'demand' ? result.active : result.demand[0];
    if (!zone) continue;
    low[t] = zone.low;
    high[t] = zone.high;
  }
  await writeFile(file, JSON.stringify({ low, high }));
  return { low, high };
}

function signal(series: Series, t: number, input: Variant): { stop: number } | null {
  const variant = baseOf(input);
  const bar = series.bars[t];
  if (!(bar.close > series.sma200[t]) || !Number.isFinite(series.atr[t])) return null;
  const rsi = series.rsi2[t];
  if (variant === 'V3') return rsi < 10 ? { stop: bar.close - MR.rsiStopAtr * series.atr[t] } : null;
  const low = series.zoneLow[t];
  const high = series.zoneHigh[t];
  if (!Number.isFinite(low)) return null;
  const entered = bar.low <= high && bar.close >= low;
  if (!entered) return null;
  if (variant === 'V2' && !(rsi < 10)) return null;
  if (variant === 'V4' && !(rsi < 5)) return null;
  return { stop: low - MR.zoneStopAtr * series.atr[t] };
}

export interface MrTrade {
  symbol: string;
  sector: string;
  tickerSplit: 'tune' | 'holdout';
  period: 'train' | 'test';
  signalIndex: number;
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  /** Net return of the position after slippage, as a fraction. */
  ret: number;
  reason: 'bounce' | 'stop' | 'time';
  rsi2: number;
}

/** One trade from a signal at t: enter at open t+1, exits decided on closes, filled next open. */
function simulate(series: Series, t: number, stop: number, variant: Variant): MrTrade | null {
  const { bars } = series;
  const entryIndex = t + 1;
  if (entryIndex >= bars.length) return null;
  const slip = MR.slippageBps / 10_000;
  const entry = bars[entryIndex].open * (1 + slip);
  for (let index = entryIndex; index < bars.length - 1; index += 1) {
    const close = bars[index].close;
    let reason: MrTrade['reason'] | null = null;
    if (close < stop) reason = 'stop';
    else if (profitExit(variant) ? close * (1 - slip) > entry : close > series.sma5[index]) reason = 'bounce';
    else if (index - entryIndex + 1 >= MR.maxHold) reason = 'time';
    if (!reason) continue;
    const exit = bars[index + 1].open * (1 - slip);
    return {
      symbol: series.symbol, sector: series.sector, tickerSplit: series.tickerSplit,
      period: bars[t].time < TEST_FROM ? 'train' : 'test',
      signalIndex: t, entryIndex, exitIndex: index + 1, entryTime: bars[entryIndex].time, exitTime: bars[index + 1].time,
      entry, exit, ret: exit / entry - 1, reason, rsi2: series.rsi2[t],
    };
  }
  return null;
}

/** Signal-level trades: one position per symbol at a time, no capital constraint. */
function signalTrades(series: Series, variant: Variant): MrTrade[] {
  const trades: MrTrade[] = [];
  let busyUntil = -1;
  for (let t = MR.window - 1; t < series.bars.length - 1; t += 1) {
    if (t < busyUntil) continue;
    const hit = signal(series, t, variant);
    if (!hit) continue;
    const trade = simulate(series, t, hit.stop, variant);
    if (!trade) continue;
    // Purge: a training trade must close before the test period opens.
    if (trade.period === 'train' && trade.exitTime >= TEST_FROM) continue;
    trades.push(trade);
    busyUntil = trade.exitIndex;
  }
  return trades;
}

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pc = (value: number, digits = 1) => (Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—');
const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : Number.NaN);

/** Block bootstrap (symbol × month) CI of the mean trade return. */
function ci(trades: readonly MrTrade[]): [number, number, number] {
  const groups = new Map<string, number[]>();
  for (const trade of trades) {
    const key = `${trade.symbol}:${new Date(trade.entryTime * 1_000).toISOString().slice(0, 7)}`;
    groups.set(key, [...(groups.get(key) ?? []), trade.ret]);
  }
  const list = [...groups.values()];
  const random = rng(5);
  const means: number[] = [];
  for (let step = 0; step < 2_000; step += 1) {
    let sum = 0;
    let count = 0;
    for (let index = 0; index < list.length; index += 1) {
      const group = list[Math.floor(random() * list.length)];
      for (const value of group) sum += value;
      count += group.length;
    }
    means.push(sum / count);
  }
  means.sort((a, b) => a - b);
  return [means[50], means[1_949], means.filter((value) => value <= 0).length / means.length];
}

/** Share of consecutive 10-trade blocks with ≥ 7 winners — the reader's own yardstick. */
function tenTradeBlocks(trades: readonly MrTrade[]): { blocks: number; share7: number; median: number } {
  const ordered = [...trades].sort((a, b) => a.entryTime - b.entryTime);
  const counts: number[] = [];
  for (let start = 0; start + 10 <= ordered.length; start += 10) counts.push(ordered.slice(start, start + 10).filter((trade) => trade.ret > 0).length);
  const sorted = [...counts].sort((a, b) => a - b);
  return { blocks: counts.length, share7: counts.filter((count) => count >= 7).length / counts.length, median: sorted[Math.floor(sorted.length / 2)] };
}

function statsRow(label: string, trades: readonly MrTrade[]): string {
  if (!trades.length) return `| ${label} | 0 | | | | | | |`;
  const wins = trades.filter((trade) => trade.ret > 0);
  const losses = trades.filter((trade) => trade.ret <= 0);
  const [lo, hi, p] = ci(trades);
  const pf = wins.reduce((s, t) => s + t.ret, 0) / Math.abs(losses.reduce((s, t) => s + t.ret, 0) || Number.NaN);
  const blocks = tenTradeBlocks(trades);
  return `| ${label} | ${trades.length} | **${pc(wins.length / trades.length)}** | ${pc(mean(wins.map((t) => t.ret)), 2)} / ${pc(mean(losses.map((t) => t.ret)), 2)} | ${pf.toFixed(2)} | **${pc(mean(trades.map((t) => t.ret)), 3)}** [${pc(lo, 3)}, ${pc(hi, 3)}] p=${p.toFixed(3)} | ${blocks.median}/10 · ${pc(blocks.share7)} | ${pc(trades.filter((t) => t.reason === 'stop').length / trades.length)} |`;
}

const HEAD = [
  '| slice | trades | win rate | avg win / avg loss | profit factor | mean net return per trade [95% CI] | median wins per 10 · share of 10-blocks ≥7 | stopped |',
  '|---|---|---|---|---|---|---|---|',
];

// ── $1,000 account ────────────────────────────────────────────────────────────

interface Account { final: number; cagr: number; maxDd: number; trades: MrTrade[]; exposure: number; benchmarkFinal: number; benchmarkMaxDd: number }

function account(series: readonly Series[], variant: Variant, from: number, commission: number): Account {
  const times = [...new Set(series.flatMap((item) => item.bars.map((bar) => bar.time)))].filter((time) => time >= from).sort((a, b) => a - b);
  const index = series.map((item) => new Map(item.bars.map((bar, i) => [bar.time, i])));
  let cash: number = MR.startingCapital;
  const open: Array<{ s: number; shares: number; entry: number; stop: number; entryIndex: number; signalIndex: number; cost: number; exitAtOpen: MrTrade['reason'] | null }> = [];
  let pending: Array<{ s: number; stop: number; rsi: number; t: number }> = [];
  const trades: MrTrade[] = [];
  const slip = MR.slippageBps / 10_000;
  let peak: number = MR.startingCapital;
  let maxDd = 0;
  let inMarketDays = 0;
  let lastEquity: number = MR.startingCapital;

  for (const time of times) {
    // 1) Exits scheduled at this open.
    for (let k = open.length - 1; k >= 0; k -= 1) {
      const position = open[k];
      const i = index[position.s].get(time);
      if (i == null || !position.exitAtOpen) continue;
      const price = series[position.s].bars[i].open * (1 - slip);
      cash += position.shares * price - commission;
      const ret = (position.shares * price - commission) / position.cost - 1;
      trades.push({
        symbol: series[position.s].symbol, sector: series[position.s].sector, tickerSplit: series[position.s].tickerSplit, period: 'test',
        signalIndex: position.signalIndex, entryIndex: position.entryIndex, exitIndex: i,
        entryTime: series[position.s].bars[position.entryIndex].time, exitTime: time,
        entry: position.entry, exit: price, ret, reason: position.exitAtOpen, rsi2: 0,
      });
      open.splice(k, 1);
    }
    // 2) Entries from yesterday's signals, most oversold first, into free slots.
    const equityAtOpen = cash + open.reduce((sum, position) => {
      const i = index[position.s].get(time);
      return sum + position.shares * (i == null ? position.entry : series[position.s].bars[i].open);
    }, 0);
    for (const order of pending.sort((a, b) => a.rsi - b.rsi)) {
      if (open.length >= MR.slots) break;
      if (open.some((position) => position.s === order.s)) continue;
      const i = index[order.s].get(time);
      if (i == null) continue;
      const budget = Math.min(cash, equityAtOpen / MR.slots);
      if (budget <= commission + 1) continue;
      const price = series[order.s].bars[i].open * (1 + slip);
      const shares = (budget - commission) / price; // fractional shares
      cash -= budget;
      open.push({ s: order.s, shares, entry: price, stop: order.stop, entryIndex: i, signalIndex: order.t, cost: budget, exitAtOpen: null });
    }
    pending = [];
    // 3) At the close: mark to market, decide exits for the next open, collect new signals.
    let equity = cash;
    for (const position of open) {
      const item = series[position.s];
      const i = index[position.s].get(time);
      if (i == null) { equity += position.shares * position.entry; continue; }
      const close = item.bars[i].close;
      equity += position.shares * close;
      if (close < position.stop) position.exitAtOpen = 'stop';
      else if (profitExit(variant) ? close * (1 - slip) > position.entry : close > item.sma5[i]) position.exitAtOpen = 'bounce';
      else if (i - position.entryIndex + 1 >= MR.maxHold) position.exitAtOpen = 'time';
    }
    if (open.length) inMarketDays += 1;
    series.forEach((item, s) => {
      const i = index[s].get(time);
      if (i == null || i < MR.window - 1 || i >= item.bars.length - 1) return;
      const hit = signal(item, i, variant);
      if (hit) pending.push({ s, stop: hit.stop, rsi: item.rsi2[i], t: i });
    });
    peak = Math.max(peak, equity);
    maxDd = Math.min(maxDd, equity / peak - 1);
    lastEquity = equity;
  }

  // Equal-weight buy & hold of the same stocks with the same $1,000.
  const start = times[0];
  const end = times.at(-1)!;
  const holdings = series.map((item, s) => {
    const i = index[s].get(start);
    return i == null ? 0 : (MR.startingCapital / series.length) / item.bars[i].open;
  });
  let bPeak = 0;
  let bDd = 0;
  let bFinal = 0;
  for (const time of times) {
    const value = series.reduce((sum, item, s) => {
      const i = index[s].get(time);
      return sum + holdings[s] * (i == null ? 0 : item.bars[i].close);
    }, 0);
    bPeak = Math.max(bPeak, value);
    bDd = Math.min(bDd, value / bPeak - 1);
    bFinal = value;
  }
  const years = (end - start) / (365.25 * 86_400);
  return {
    final: lastEquity,
    cagr: (lastEquity / MR.startingCapital) ** (1 / years) - 1,
    maxDd,
    trades,
    exposure: inMarketDays / times.length,
    benchmarkFinal: bFinal,
    benchmarkMaxDd: bDd,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const cacheDir = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : join(tmpdir(), 'portkheaw-sr-backtest');
  const universe = await loadUniverse(cacheDir);
  const series: Series[] = [];
  for (const item of universe) {
    const closes = item.bars.map((bar) => bar.close);
    const zones = await zoneArrays(item.symbol, item.bars, cacheDir);
    series.push({
      ...item,
      sma5: sma(closes, 5),
      sma200: sma(closes, 200),
      rsi2: rsiSeries(closes, 2),
      atr: atrSeriesFull(item.bars, 14),
      zoneLow: zones.low,
      zoneHigh: zones.high,
    });
    process.stderr.write(`${item.symbol} `);
  }
  process.stderr.write('\n');

  const out: string[] = [];
  const byVariant = new Map<Variant, MrTrade[]>(VARIANTS.map((variant) => [variant, series.flatMap((item) => signalTrades(item, variant))]));

  out.push('## Step 1 — choose on the TRAINING split only (tune tickers × pre-2022)', ...HEAD);
  for (const variant of VARIANTS) out.push(statsRow(variant, byVariant.get(variant)!.filter((t) => t.tickerSplit === 'tune' && t.period === 'train')));

  // Selection rule, fixed in advance: highest training mean net return among
  // variants whose training win rate is ≥ 70% and that have ≥ 100 trades.
  const eligible = VARIANTS.map((variant) => {
    const train = byVariant.get(variant)!.filter((t) => t.tickerSplit === 'tune' && t.period === 'train');
    return { variant, n: train.length, win: train.filter((t) => t.ret > 0).length / train.length, mean: mean(train.map((t) => t.ret)) };
  }).filter((item) => item.n >= 100 && item.win >= 0.7).sort((a, b) => b.mean - a.mean);
  const chosen = eligible[0]?.variant ?? null;
  out.push('', `Chosen on training data: **${chosen ?? 'none — no variant reached 70% win rate with ≥100 trades'}**`);

  out.push('', '## Step 2 — every variant on UNSEEN data (holdout tickers × 2022+); only the chosen one counts', ...HEAD);
  for (const variant of VARIANTS) out.push(statsRow(`${variant}${variant === chosen ? ' (chosen)' : ''}`, byVariant.get(variant)!.filter((t) => t.tickerSplit === 'holdout' && t.period === 'test')));

  if (chosen) {
    const unseen = byVariant.get(chosen)!.filter((t) => t.tickerSplit === 'holdout' && t.period === 'test');
    out.push('', `## Step 3 — ${chosen} UNSEEN breakdown`, ...HEAD);
    for (const sector of Object.keys(UNIVERSE)) out.push(statsRow(sector, unseen.filter((t) => t.sector === sector)));
    for (const year of [...new Set(unseen.map((t) => new Date(t.entryTime * 1_000).getUTCFullYear()))].sort()) {
      out.push(statsRow(String(year), unseen.filter((t) => new Date(t.entryTime * 1_000).getUTCFullYear() === year)));
    }

    out.push('', `## Step 4 — $1,000 account per sector, ${chosen}, 2022-01 → latest (unseen time; 5 slots × 20%, fractional shares)`);
    out.push('| sector | trades | win rate | median wins/10 | final ($0 comm.) | CAGR | max DD | time in market | final ($1/order) | buy & hold final | B&H max DD |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const sector of Object.keys(UNIVERSE)) {
      const members = series.filter((item) => item.sector === sector);
      const base = account(members, chosen, TEST_FROM, 0);
      const stress = account(members, chosen, TEST_FROM, MR.stressCommission);
      const wins = base.trades.filter((t) => t.ret > 0).length;
      out.push(`| ${sector} | ${base.trades.length} | **${pc(wins / base.trades.length)}** | ${tenTradeBlocks(base.trades).median}/10 | $${base.final.toFixed(0)} | ${pc(base.cagr)} | ${pc(base.maxDd)} | ${pc(base.exposure)} | $${stress.final.toFixed(0)} | $${base.benchmarkFinal.toFixed(0)} | ${pc(base.benchmarkMaxDd)} |`);
    }
  }
  console.log(out.join('\n'));
}

if (process.argv[1]?.includes('sr-zone-mean-reversion')) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
