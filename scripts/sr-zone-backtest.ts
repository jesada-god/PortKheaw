/**
 * Walk-forward backtest of the Supply/Demand zone engine.
 *
 * No look-ahead, by construction:
 *   - On every publication day t the engine is handed ONLY the 252 completed
 *     daily bars ending at t (the same 12-month window the chart shows) and the
 *     close of t as the accepted price.
 *   - Outcomes are read from bars t+1 onward; nothing after t ever reaches the
 *     engine, its confluence inputs or the features.
 *
 * Outcome of a zone (fixed before any result was seen):
 *   - touched: a bar in t+1..t+H overlaps the zone (a gap clean through the zone
 *     counts as touched AND broken);
 *   - hold: after the touch bar, price travels R × ATR(t) away from the zone's
 *     facing edge before any close beyond the zone's far edge, within T bars;
 *   - break: a close beyond the far edge first (same-bar ambiguity → break);
 *   - stall: neither within T bars.
 *   accuracy = hold / touched   (stalls count against the zone).
 *
 * Each real touch is counted once: per (symbol, side, touch bar) only the latest
 * publication before the touch is kept — what a reader would have been looking
 * at. A control zone (same width, same side, distance jittered ±0.75 ATR by a
 * seeded RNG) is scored with identical rules as the no-skill baseline.
 *
 *   node --import=tsx scripts/sr-zone-backtest.ts [--cache <dir>] [--out <file.json>]
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  classifySupplyDemandZones,
  detectSupplyDemandZones,
  type SRZone,
  type SupplyDemandConfig,
  type ZoneBar,
} from '@/src/lib/analytics/supply-demand';
import { calculateVisibleRangeVolumeProfile } from '@/src/lib/analytics/institutional-sr/visible-range-profile';

export const UNIVERSE: Record<string, string[]> = {
  Technology: ['AAPL', 'MSFT', 'NVDA', 'AMD', 'INTC', 'ORCL', 'CSCO', 'ADBE', 'CRM', 'QCOM'],
  Financials: ['JPM', 'BAC', 'WFC', 'GS', 'MS', 'C', 'AXP', 'SCHW', 'BLK', 'USB'],
  Healthcare: ['JNJ', 'PFE', 'MRK', 'ABBV', 'UNH', 'LLY', 'TMO', 'ABT', 'BMY', 'AMGN'],
  Energy: ['XOM', 'CVX', 'COP', 'SLB', 'EOG', 'OXY', 'PSX', 'MPC', 'VLO', 'HAL'],
  ConsumerDiscretionary: ['AMZN', 'TSLA', 'HD', 'MCD', 'NKE', 'SBUX', 'LOW', 'TGT', 'BKNG', 'CMG'],
};

/** Time split: training publications strictly before this date. */
export const TEST_FROM = Date.UTC(2022, 0, 1) / 1_000;

export const RULES = { window: 252, touchHorizon: 20, resolveBars: 10, reactionAtr: 1 } as const;

export interface Bar extends ZoneBar { volume: number | null }

export async function loadBars(symbol: string, cacheDir: string): Promise<Bar[]> {
  const file = join(cacheDir, `${symbol}.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8')) as Bar[];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1d&events=split`;
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!response.ok) throw new Error(`${symbol}: HTTP ${response.status}`);
  const payload = await response.json() as {
    chart: { result: Array<{ timestamp: number[]; indicators: { quote: Array<Record<'open' | 'high' | 'low' | 'close' | 'volume', Array<number | null>>> } }> };
  };
  const result = payload.chart.result[0];
  const quote = result.indicators.quote[0];
  const today = new Date().toISOString().slice(0, 10);
  // Split-adjusted (not dividend-adjusted) OHLC; a scale change cannot leak information.
  const bars = result.timestamp.flatMap((time, index): Bar[] => {
    const [open, high, low, close] = [quote.open[index], quote.high[index], quote.low[index], quote.close[index]];
    if ([open, high, low, close].some((value) => value == null || !Number.isFinite(value) || value <= 0)) return [];
    if (new Date(time * 1_000).toISOString().slice(0, 10) === today) return []; // possibly still forming
    return [{ time, open: open!, high: Math.max(high!, open!, close!), low: Math.min(low!, open!, close!), close: close!, volume: quote.volume[index] ?? null }];
  });
  await writeFile(file, JSON.stringify(bars));
  return bars;
}

export type Outcome = 'hold' | 'break' | 'stall';

/**
 * Primary metric (the reader's definition): after price enters the zone, does it
 * CLOSE back out on the side it came from (demand: close above the zone top;
 * supply: close below the zone bottom) before closing through the far edge?
 * The touch bar itself counts — a wick into demand that closes back above it is
 * the textbook rejection. Gap through → break. Inside for T bars → stall.
 * `strong` is the stricter secondary metric: an R × ATR travel away first.
 */
export function evaluateZone(
  bars: readonly Bar[],
  t: number,
  zone: { low: number; high: number; role: 'supply' | 'demand' },
  atr: number,
): { touchIndex: number; outcome: Outcome; strong: Outcome } | null {
  const strong = evaluateStrong(bars, t, zone, atr);
  if (!strong) return null;
  if (strong.outcome === 'break' && strong.gap) return { touchIndex: strong.touchIndex, outcome: 'break', strong: 'break' };
  const end = strong.touchIndex + RULES.resolveBars;
  for (let index = strong.touchIndex; index <= end; index += 1) {
    const close = bars[index].close;
    if (zone.role === 'demand' ? close < zone.low : close > zone.high) return { touchIndex: strong.touchIndex, outcome: 'break', strong: strong.outcome };
    if (zone.role === 'demand' ? close > zone.high : close < zone.low) return { touchIndex: strong.touchIndex, outcome: 'hold', strong: strong.outcome };
  }
  return { touchIndex: strong.touchIndex, outcome: 'stall', strong: strong.outcome };
}

function evaluateStrong(
  bars: readonly Bar[],
  t: number,
  zone: { low: number; high: number; role: 'supply' | 'demand' },
  atr: number,
): { touchIndex: number; outcome: Outcome; gap?: boolean } | null {
  const last = Math.min(bars.length - 1, t + RULES.touchHorizon);
  let touchIndex = -1;
  for (let index = t + 1; index <= last; index += 1) {
    const bar = bars[index];
    if (zone.role === 'demand') {
      if (bar.high < zone.low) return bars.length - 1 >= index + RULES.resolveBars ? { touchIndex: index, outcome: 'break', gap: true } : null;
      if (bar.low <= zone.high) { touchIndex = index; break; }
    } else {
      if (bar.low > zone.high) return bars.length - 1 >= index + RULES.resolveBars ? { touchIndex: index, outcome: 'break', gap: true } : null;
      if (bar.high >= zone.low) { touchIndex = index; break; }
    }
  }
  if (touchIndex < 0) return null;
  const target = zone.role === 'demand' ? zone.high + RULES.reactionAtr * atr : zone.low - RULES.reactionAtr * atr;
  const end = Math.min(bars.length - 1, touchIndex + RULES.resolveBars);
  // Not enough future to resolve → not an event at all (never guessed).
  if (end < touchIndex + RULES.resolveBars) return null;
  for (let index = touchIndex; index <= end; index += 1) {
    const bar = bars[index];
    const broke = zone.role === 'demand' ? bar.close < zone.low : bar.close > zone.high;
    if (broke) return { touchIndex, outcome: 'break' };
    // The touch bar's extreme may predate the touch, so it never counts as the reaction.
    const reached = zone.role === 'demand' ? bar.high >= target : bar.low <= target;
    if (index > touchIndex && reached) return { touchIndex, outcome: 'hold' };
  }
  return { touchIndex, outcome: 'stall' };
}

/** Deterministic RNG (mulberry32). */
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

/** Wilder RSI; value at i uses closes ≤ i only. */
export function rsiSeries(closes: readonly number[], period = 14): number[] {
  const out = Array<number>(closes.length).fill(50);
  let gain = 0;
  let loss = 0;
  for (let index = 1; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    const up = Math.max(change, 0);
    const down = Math.max(-change, 0);
    if (index <= period) { gain += up / period; loss += down / period; } else {
      gain = (gain * (period - 1) + up) / period;
      loss = (loss * (period - 1) + down) / period;
    }
    if (index >= period) out[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Wilder ATR; value at i uses bars ≤ i only. */
export function atrSeriesFull(bars: readonly Bar[], period: number): number[] {
  const out = Array<number>(bars.length).fill(Number.NaN);
  let value = 0;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    const range = index === 0 ? bar.high - bar.low : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[index - 1].close), Math.abs(bar.low - bars[index - 1].close));
    value = index < period ? value + range / period : (value * (period - 1) + range) / period;
    if (index >= period - 1) out[index] = value;
  }
  return out;
}

function emaAt(values: readonly number[], period: number): number[] {
  const out: number[] = [];
  const k = 2 / (period + 1);
  values.forEach((value, index) => out.push(index === 0 ? value : value * k + out[index - 1] * (1 - k)));
  return out;
}

export interface ZoneEvent {
  symbol: string;
  sector: string;
  tickerSplit: 'tune' | 'holdout';
  period: 'train' | 'test';
  publishIndex: number;
  touchIndex: number;
  role: 'supply' | 'demand';
  outcome: Outcome;
  /** Stricter secondary metric: R × ATR travel before the far-edge close. */
  strong: Outcome;
  control: boolean;
  zone: Pick<SRZone, 'rank' | 'score' | 'touches' | 'heldCount' | 'brokenCount' | 'isFresh' | 'isFlipped' | 'mergedCount' | 'confluences' | 'scoreBreakdown'> | null;
  /** Features known at t. */
  features: Record<string, number>;
  /** The published zone and its day; a control keeps its parent's. */
  published: { low: number; high: number; index: number };
}

export interface RunOptions {
  config?: Partial<SupplyDemandConfig>;
  useVolumeProfile?: boolean;
}

/** Walk the series one publication per bar; keep the latest publication per touch. */
export function backtestSymbol(symbol: string, sector: string, tickerSplit: 'tune' | 'holdout', bars: readonly Bar[], options: RunOptions = {}): ZoneEvent[] {
  const latest = new Map<string, ZoneEvent>();
  const random = rng([...symbol].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7));
  const closes = bars.map((bar) => bar.close);
  const ema50 = emaAt(closes, 50);
  const ema200 = emaAt(closes, 200);
  const context = new Map<number, { atr: number; trendUp: number; period: 'train' | 'test' }>();
  const rsi = rsiSeries(closes);
  const atr14 = atrSeriesFull(bars, 14);
  const atr100 = atrSeriesFull(bars, 100);

  /** Market context at t, from bars ≤ t only; oriented so + means "toward a bounce" side. */
  const contextAt = (t: number, role: 'supply' | 'demand', atr: number): Record<string, number> => {
    const price = closes[t];
    const sign = role === 'demand' ? 1 : -1;
    return {
      withTrend: sign * (price > ema50[t] ? 1 : -1),
      slopeWith: sign * (ema50[t] - ema50[Math.max(0, t - 10)]) / atr,
      regimeWith: sign * (price > ema200[t] ? 1 : -1),
      approach5: sign * (closes[t - 5] - price) / atr,
      approach1: sign * (closes[t - 1] - price) / atr,
      rsiStretch: sign * (50 - rsi[t]),
      volRatio: atr14[t] / atr100[t],
      atrPct: (atr14[t] / price) * 100,
    };
  };

  for (let t = RULES.window - 1; t < bars.length - 1; t += 1) {
    const window = bars.slice(t - RULES.window + 1, t + 1); // bars[0..t] only
    const detection = detectSupplyDemandZones(window, options.config);
    if (detection.status !== 'available') continue;
    const profile = options.useVolumeProfile === false ? null : calculateVisibleRangeVolumeProfile(window.map((bar) => ({
      date: new Date(bar.time * 1_000).toISOString(), open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume,
    })));
    const result = classifySupplyDemandZones(detection, bars[t].close, {
      volumeProfile: profile?.status === 'available' ? { poc: profile.poc, hvn: profile.hvn } : null,
    }, options.config);
    if (result.status !== 'available') continue;
    const atr = result.atr;
    const price = bars[t].close;
    const period = bars[t].time < TEST_FROM ? 'train' : 'test';
    const trendUp = price > ema50[t] ? 1 : -1;

    for (const zone of [...result.supply, ...result.demand]) {
      const role = zone.role as 'supply' | 'demand';
      const edge = role === 'demand' ? zone.high : zone.low;
      const distanceAtr = Math.abs(price - edge) / atr;
      const width = zone.high - zone.low;
      const features: Record<string, number> = {
        score: zone.score,
        rank: zone.rank,
        touches: zone.touches,
        held: zone.heldCount,
        broken: zone.brokenCount,
        fresh: zone.isFresh ? 1 : 0,
        flipped: zone.isFlipped ? 1 : 0,
        merged: zone.mergedCount,
        ob: zone.confluences.includes('OB') ? 1 : 0,
        vpvr: zone.confluences.includes('POC') || zone.confluences.includes('VPVR_HVN') ? 1 : 0,
        departure: zone.scoreBreakdown.some((part) => part.id === 'departure') ? 1 : 0,
        distanceAtr,
        widthAtr: width / atr,
        ageBars: Math.max(0, (bars[t].time - Date.parse(zone.createdDate) / 1_000) / 86_400 * (5 / 7)),
        heldRatio: zone.heldCount + zone.brokenCount > 0 ? zone.heldCount / (zone.heldCount + zone.brokenCount) : 0.5,
        ...contextAt(t, role, atr),
        roundInside: (() => {
          const step = price >= 200 ? 10 : price >= 50 ? 5 : 1;
          return Math.floor(zone.high / step) * step >= zone.low ? 1 : 0;
        })(),
      };
      const push = (event: ZoneEvent) => {
        const key = `${event.control ? 'c' : 'z'}:${event.role}:${event.touchIndex}`;
        const previous = latest.get(key);
        if (!previous || previous.publishIndex < event.publishIndex
          || (previous.publishIndex === event.publishIndex && (previous.zone?.rank ?? 9) > (event.zone?.rank ?? 9))) {
          latest.set(key, event);
        }
      };
      const real = evaluateZone(bars, t, { low: zone.low, high: zone.high, role }, atr);
      if (real) {
        push({
          symbol, sector, tickerSplit, period, publishIndex: t, touchIndex: real.touchIndex, role, outcome: real.outcome, strong: real.strong, control: false,
          zone: {
            rank: zone.rank, score: zone.score, touches: zone.touches, heldCount: zone.heldCount, brokenCount: zone.brokenCount,
            isFresh: zone.isFresh, isFlipped: zone.isFlipped, mergedCount: zone.mergedCount, confluences: zone.confluences,
            scoreBreakdown: zone.scoreBreakdown,
          },
          features,
          published: { low: zone.low, high: zone.high, index: t },
        });
      }
    }
    context.set(t, { atr, trendUp, period });
  }

  // Null model: for every real touch, a zone of the same side, the same width and
  // the same distance (both in ATR) and the same trend alignment, placed on a
  // random day of the same stock and period — structure removed, everything
  // else held fixed. Retried until it, too, is touched (real events are touches).
  const real = [...latest.values()];
  const days = [...context.entries()];
  const controls: ZoneEvent[] = [];
  for (const event of real) {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const [day, info] = days[Math.floor(random() * days.length)];
      const alignment = event.role === 'demand' ? info.trendUp : -info.trendUp;
      if (info.period !== event.period || alignment !== event.features.withTrend) continue;
      const price = bars[day].close;
      const width = event.features.widthAtr * info.atr;
      const edge = event.role === 'demand' ? price - event.features.distanceAtr * info.atr : price + event.features.distanceAtr * info.atr;
      const zone = event.role === 'demand' ? { low: edge - width, high: edge, role: event.role } : { low: edge, high: edge + width, role: event.role };
      const outcome = evaluateZone(bars, day, zone, info.atr);
      if (!outcome) continue;
      controls.push({ ...event, features: { ...event.features, ...contextAt(day, event.role, info.atr) }, publishIndex: day, touchIndex: outcome.touchIndex, outcome: outcome.outcome, strong: outcome.strong, control: true, zone: null });
      break;
    }
  }
  return [...real, ...controls];
}

export async function loadUniverse(cacheDir: string): Promise<Array<{ symbol: string; sector: string; tickerSplit: 'tune' | 'holdout'; bars: Bar[] }>> {
  await mkdir(cacheDir, { recursive: true });
  const out: Array<{ symbol: string; sector: string; tickerSplit: 'tune' | 'holdout'; bars: Bar[] }> = [];
  for (const [sector, symbols] of Object.entries(UNIVERSE)) {
    for (const [index, symbol] of symbols.entries()) {
      const bars = await loadBars(symbol, cacheDir);
      // Alternate within the sector: even positions tune, odd positions are held out.
      out.push({ symbol, sector, tickerSplit: index % 2 === 0 ? 'tune' : 'holdout', bars });
    }
  }
  return out;
}

/** All a success rate needs to know about an event. */
export type ScoredEvent = Pick<ZoneEvent, 'outcome' | 'strong' | 'control'>;

export function rate(events: readonly ScoredEvent[], metric: 'outcome' | 'strong' = 'outcome'): { n: number; hold: number; brk: number; stall: number; accuracy: number } {
  const hold = events.filter((event) => event[metric] === 'hold').length;
  const brk = events.filter((event) => event[metric] === 'break').length;
  const stall = events.length - hold - brk;
  return { n: events.length, hold, brk, stall, accuracy: events.length ? hold / events.length : Number.NaN };
}

export const pct = (value: number) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—');

/** Controls carry their parent zone's features, so any feature slice is a matched comparison. */
export function row(label: string, events: readonly ScoredEvent[]): string {
  const real = events.filter((event) => !event.control);
  const control = events.filter((event) => event.control);
  const [a, b, c, d] = [rate(real), rate(control), rate(real, 'strong'), rate(control, 'strong')];
  return `| ${label} | ${a.n} | **${pct(a.accuracy)}** | ${pct(b.accuracy)} | ${pct(a.accuracy - b.accuracy)} | ${pct(c.accuracy)} | ${pct(d.accuracy)} | ${pct(c.accuracy - d.accuracy)} |`;
}

export const HEADER = [
  '| slice | touches | bounce (accuracy) | random-zone bounce | edge | strong ≥1 ATR | random strong | edge |',
  '|---|---|---|---|---|---|---|---|',
];

export function report(events: readonly ZoneEvent[]): string {
  const lines = [...HEADER];
  const unseen = events.filter((event) => event.tickerSplit === 'holdout' && event.period === 'test');
  lines.push(row('**UNSEEN: holdout tickers × 2022+**', unseen));
  lines.push(row('tune tickers × train period', events.filter((event) => event.tickerSplit === 'tune' && event.period === 'train')));
  lines.push(row('all', events));
  for (const sector of Object.keys(UNIVERSE)) lines.push(row(`unseen · ${sector}`, unseen.filter((event) => event.sector === sector)));
  for (const role of ['demand', 'supply'] as const) lines.push(row(`unseen · ${role}`, unseen.filter((event) => event.role === role)));
  for (const [low, high] of [[0, 50], [50, 60], [60, 70], [70, 80], [80, 101]] as const) {
    lines.push(row(`unseen · score ${low}–${high - 1}`, unseen.filter((event) => event.features.score >= low && event.features.score < high)));
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const cacheDir = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : join(tmpdir(), 'portkheaw-sr-backtest');
  const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  // Engine overrides as JSON in SR_BACKTEST_CONFIG (env, so no shell quoting issues).
  const config = process.env.SR_BACKTEST_CONFIG ? JSON.parse(process.env.SR_BACKTEST_CONFIG) as Partial<SupplyDemandConfig> : undefined;
  // --tune-only: run just the tuning tickers, so a variant search never reads the holdout.
  const tuneOnly = args.includes('--tune-only');
  const universe = (await loadUniverse(cacheDir)).filter((item) => !tuneOnly || item.tickerSplit === 'tune');
  const events: ZoneEvent[] = [];
  for (const item of universe) {
    events.push(...backtestSymbol(item.symbol, item.sector, item.tickerSplit, item.bars, { config }));
    process.stderr.write(`${item.symbol} `);
  }
  process.stderr.write('\n');
  console.log(report(events));
  if (outFile) await writeFile(outFile, JSON.stringify(events));
}

if (process.argv[1]?.includes('sr-zone-backtest')) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
