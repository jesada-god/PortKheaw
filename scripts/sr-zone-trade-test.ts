/**
 * Institutional-grade test of the Supply/Demand zones as a TRADEABLE signal.
 *
 * Every rule below was fixed before this file was first run. Results are not
 * allowed to feed back into the rules; the only fitted component (the optional
 * meta-model) is fitted on the training split and judged on data it never saw.
 *
 * ── Information set (no look-ahead) ────────────────────────────────────────
 *   Signal day t: the engine sees the 252 completed daily bars ending at t and
 *   the close of t. Every feature is computed from bars ≤ t. Orders act from
 *   t+1. Train trades must have EXITED before the test start (purge/embargo).
 *
 * ── Execution (pessimistic where the daily bar is ambiguous) ───────────────
 *   Long  at the rank-1 demand zone: buy limit = zone top, stop = zone bottom
 *         − 0.10 ATR, target = entry + k·R (k = 2 primary; 1 and 1.5 reported).
 *   Short at the rank-1 supply zone: mirror image.
 *   - Order lives 5 bars, refreshed by each day's signal (latest signal wins).
 *   - A bar that OPENS beyond the stop before the fill cancels the order.
 *   - Fill at min(open, limit) for a long (gap into the zone fills at the open).
 *   - R = planned risk |limit − stop| (size is set when the order is sent);
 *     target = limit ± k·R, as a bracket order placed with the entry.
 *   - Fill bar: if its low reaches the stop, the trade is stopped (we assume the
 *     low came after the fill); the target is never credited on the fill bar.
 *   - Later bars: stop checked before target on the same bar; a gap through the
 *     stop exits at the open (slippage), a gap through the target at the open.
 *   - Time stop: exit at the close of bar fill+10.
 *   - One position per symbol per side: a new fill while one is open is skipped.
 *   - Costs: 5 bps per side (commission + spread + impact for mega-caps) plus
 *     5 bps extra on stop exits. Stress test at 2× costs. Borrow ignored.
 *
 * ── Statistics ──────────────────────────────────────────────────────────────
 *   Expectancy in R net of costs; win rate; profit factor; 95% CI and one-sided
 *   p-value from a block bootstrap (blocks = symbol × calendar month, so
 *   clustered, overlapping trades are not treated as independent).
 *   Null: identical trade rules on a zone of the same side, width and distance
 *   (in ATR) and the same trend alignment, placed on a random day of the same
 *   stock and period. Edge = real − null.
 *   Multiple testing: Bonferroni over every configuration tried in this study.
 *
 * ── Pre-registered pass criteria (all must hold on the UNSEEN split) ────────
 *   C1 expectancy > 0 with bootstrap 95% CI lower bound > 0
 *   C2 edge vs null > 0 with 95% CI lower bound > 0
 *   C3 one-sided p < 0.05 / M (M = configurations tried)
 *   C4 expectancy > 0 in ≥ 4 of 5 sectors and in ≥ 3 of the test years
 *   C5 expectancy still > 0 at 2× costs
 *
 * Known biases (cannot be removed with free data, disclosed instead):
 *   survivorship (universe chosen today), split- but not dividend-adjusted
 *   prices (ex-dividend drops penalise longs and flatter shorts slightly).
 *
 *   node --import=tsx scripts/sr-zone-trade-test.ts --cache <dir> [--out trades.json]
 */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classifySupplyDemandZones, detectSupplyDemandZones, type SRZone } from '@/src/lib/analytics/supply-demand';
import { calculateVisibleRangeVolumeProfile } from '@/src/lib/analytics/institutional-sr/visible-range-profile';
import { TEST_FROM, UNIVERSE, atrSeriesFull, loadUniverse, rsiSeries, type Bar } from './sr-zone-backtest';
import { auc, fitLogistic, predict } from './sr-zone-research';

export const PROTOCOL = {
  window: 252,
  orderValidBars: 5,
  stopBufferAtr: 0.1,
  targets: [1, 1.5, 2] as const,
  primary: 2,
  timeStopBars: 10,
  costPerSideBps: 5,
  stopSlipBps: 5,
  bootstrap: 2000,
  /** Configurations tried across the whole study, for Bonferroni. */
  configurationsTried: 8,
} as const;

type Side = 'long' | 'short';
type TargetKey = '1' | '1.5' | '2';

export interface Trade {
  symbol: string;
  sector: string;
  tickerSplit: 'tune' | 'holdout';
  period: 'train' | 'test';
  side: Side;
  control: boolean;
  signalIndex: number;
  fillIndex: number;
  fillTime: number;
  /** Exit of the primary-target version, for the overlap rule and the calendar. */
  exitIndex: number;
  exitTime: number;
  reason: 'stop' | 'target' | 'time';
  /** Net R per target multiple, at 1× and 2× costs. */
  r: Record<TargetKey, number>;
  rStress: Record<TargetKey, number>;
  features: Record<string, number>;
}

/**
 * `limit` and `stop` are the bracket as placed; position size is fixed by the
 * PLANNED risk |limit − stop| when the order is sent, so a gap fill at a better
 * price cannot shrink the R unit (and inflate losses) after the fact.
 */
interface Fill { fillIndex: number; entry: number; limit: number; stop: number }

/** Order placement and fill, reading bars after t only. */
function fill(bars: readonly Bar[], t: number, side: Side, limit: number, stop: number): Fill | null {
  for (let index = t + 1; index <= Math.min(bars.length - 1, t + PROTOCOL.orderValidBars); index += 1) {
    const bar = bars[index];
    if (side === 'long') {
      if (bar.open <= stop) return null;
      if (bar.low <= limit) return { fillIndex: index, entry: Math.min(bar.open, limit), limit, stop };
    } else {
      if (bar.open >= stop) return null;
      if (bar.high >= limit) return { fillIndex: index, entry: Math.max(bar.open, limit), limit, stop };
    }
  }
  return null;
}

function exit(bars: readonly Bar[], side: Side, position: Fill, k: number, costScale: number): { exitIndex: number; netR: number; reason: Trade['reason'] } {
  const sign = side === 'long' ? 1 : -1;
  const risk = Math.abs(position.limit - position.stop);
  const target = position.limit + sign * k * risk;
  const close = (exitIndex: number, price: number, reason: Trade['reason']) => {
    const gross = (sign * (price - position.entry)) / risk;
    const bps = (position.entry + price) * PROTOCOL.costPerSideBps + (reason === 'stop' ? price * PROTOCOL.stopSlipBps : 0);
    return { exitIndex, netR: gross - (costScale * bps) / 10_000 / risk, reason };
  };
  const first = bars[position.fillIndex];
  if (side === 'long' ? first.low <= position.stop : first.high >= position.stop) return close(position.fillIndex, position.stop, 'stop');
  const last = position.fillIndex + PROTOCOL.timeStopBars;
  for (let index = position.fillIndex + 1; index <= last; index += 1) {
    const bar = bars[index];
    if (side === 'long') {
      if (bar.open <= position.stop) return close(index, bar.open, 'stop');
      if (bar.low <= position.stop) return close(index, position.stop, 'stop');
      if (bar.open >= target) return close(index, bar.open, 'target');
      if (bar.high >= target) return close(index, target, 'target');
    } else {
      if (bar.open >= position.stop) return close(index, bar.open, 'stop');
      if (bar.high >= position.stop) return close(index, position.stop, 'stop');
      if (bar.open <= target) return close(index, bar.open, 'target');
      if (bar.low <= target) return close(index, target, 'target');
    }
  }
  return close(last, bars[last].close, 'time');
}

/** Full trade from an order at t, or null when unfilled, cancelled or unresolvable. */
function trade(bars: readonly Bar[], t: number, side: Side, zone: { low: number; high: number }, atr: number) {
  const limit = side === 'long' ? zone.high : zone.low;
  const stop = side === 'long' ? zone.low - PROTOCOL.stopBufferAtr * atr : zone.high + PROTOCOL.stopBufferAtr * atr;
  const position = fill(bars, t, side, limit, stop);
  if (!position || position.fillIndex + PROTOCOL.timeStopBars >= bars.length) return null;
  const r = {} as Record<TargetKey, number>;
  const rStress = {} as Record<TargetKey, number>;
  let primary: ReturnType<typeof exit> | null = null;
  for (const k of PROTOCOL.targets) {
    const key = String(k) as TargetKey;
    const result = exit(bars, side, position, k, 1);
    r[key] = result.netR;
    rStress[key] = exit(bars, side, position, k, 2).netR;
    if (k === PROTOCOL.primary) primary = result;
  }
  return { position, r, rStress, primary: primary! };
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

function ema(values: readonly number[], period: number): number[] {
  const out: number[] = [];
  const k = 2 / (period + 1);
  values.forEach((value, index) => out.push(index === 0 ? value : value * k + out[index - 1] * (1 - k)));
  return out;
}

export function tradeSymbol(symbol: string, sector: string, tickerSplit: 'tune' | 'holdout', bars: readonly Bar[]): Trade[] {
  const closes = bars.map((bar) => bar.close);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi = rsiSeries(closes);
  const atr14 = atrSeriesFull(bars, 14);
  const atr100 = atrSeriesFull(bars, 100);
  const random = rng([...symbol].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 11));
  const days: Array<{ t: number; atr: number; trendUp: number; period: 'train' | 'test' }> = [];

  const contextAt = (t: number, side: Side, atr: number): Record<string, number> => {
    const sign = side === 'long' ? 1 : -1;
    const price = closes[t];
    return {
      withTrend: sign * (price > ema50[t] ? 1 : -1),
      slopeWith: (sign * (ema50[t] - ema50[Math.max(0, t - 10)])) / atr,
      regimeWith: sign * (price > ema200[t] ? 1 : -1),
      approach5: (sign * (closes[t - 5] - price)) / atr,
      approach1: (sign * (closes[t - 1] - price)) / atr,
      rsiStretch: sign * (50 - rsi[t]),
      volRatio: atr14[t] / atr100[t],
      atrPct: (atr14[t] / price) * 100,
    };
  };
  const zoneFeatures = (zone: SRZone, price: number, atr: number): Record<string, number> => ({
    score: zone.score,
    touches: zone.touches,
    heldRatio: zone.heldCount + zone.brokenCount > 0 ? zone.heldCount / (zone.heldCount + zone.brokenCount) : 0.5,
    fresh: zone.isFresh ? 1 : 0,
    flipped: zone.isFlipped ? 1 : 0,
    merged: zone.mergedCount,
    ob: zone.confluences.includes('OB') ? 1 : 0,
    vpvr: zone.confluences.includes('POC') || zone.confluences.includes('VPVR_HVN') ? 1 : 0,
    distanceAtr: Math.abs(price - (zone.role === 'demand' ? zone.high : zone.low)) / atr,
    widthAtr: (zone.high - zone.low) / atr,
  });

  const latest = new Map<string, Trade>();
  for (let t = PROTOCOL.window - 1; t < bars.length - 1; t += 1) {
    const window = bars.slice(t - PROTOCOL.window + 1, t + 1);
    const detection = detectSupplyDemandZones(window);
    if (detection.status !== 'available') continue;
    const profile = calculateVisibleRangeVolumeProfile(window.map((bar) => ({
      date: new Date(bar.time * 1_000).toISOString(), open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume,
    })));
    const result = classifySupplyDemandZones(detection, closes[t], {
      volumeProfile: profile.status === 'available' ? { poc: profile.poc, hvn: profile.hvn } : null,
    });
    if (result.status !== 'available') continue;
    const atr = result.atr;
    const period = bars[t].time < TEST_FROM ? 'train' : 'test';
    days.push({ t, atr, trendUp: closes[t] > ema50[t] ? 1 : -1, period });
    for (const [side, zone] of [['long', result.demand[0]], ['short', result.supply[0]]] as Array<[Side, SRZone | undefined]>) {
      if (!zone) continue;
      const outcome = trade(bars, t, side, zone, atr);
      if (!outcome) continue;
      const key = `${side}:${outcome.position.fillIndex}`;
      const previous = latest.get(key);
      if (previous && previous.signalIndex >= t) continue;
      latest.set(key, {
        symbol, sector, tickerSplit, period, side, control: false, signalIndex: t,
        fillIndex: outcome.position.fillIndex, fillTime: bars[outcome.position.fillIndex].time,
        exitIndex: outcome.primary.exitIndex, exitTime: bars[outcome.primary.exitIndex].time, reason: outcome.primary.reason,
        r: outcome.r, rStress: outcome.rStress,
        features: { ...zoneFeatures(zone, closes[t], atr), ...contextAt(t, side, atr) },
      });
    }
  }

  // One position per symbol per side; purge train trades that exit inside the test period.
  const kept: Trade[] = [];
  for (const side of ['long', 'short'] as const) {
    let openUntil = -1;
    for (const item of [...latest.values()].filter((entry) => entry.side === side).sort((a, b) => a.fillIndex - b.fillIndex)) {
      if (item.fillIndex <= openUntil) continue;
      if (item.period === 'train' && item.exitTime >= TEST_FROM) continue;
      kept.push(item);
      openUntil = item.exitIndex;
    }
  }

  // Null: same rules, same geometry in ATR, same side and trend alignment, random day.
  const controls: Trade[] = [];
  for (const item of kept) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const day = days[Math.floor(random() * days.length)];
      const alignment = item.side === 'long' ? day.trendUp : -day.trendUp;
      if (day.period !== item.period || alignment !== item.features.withTrend) continue;
      const price = closes[day.t];
      const width = item.features.widthAtr * day.atr;
      const edge = item.side === 'long' ? price - item.features.distanceAtr * day.atr : price + item.features.distanceAtr * day.atr;
      const zone = item.side === 'long' ? { low: edge - width, high: edge } : { low: edge, high: edge + width };
      const outcome = trade(bars, day.t, item.side, zone, day.atr);
      if (!outcome) continue;
      if (item.period === 'train' && bars[outcome.primary.exitIndex].time >= TEST_FROM) continue;
      controls.push({
        ...item, control: true, signalIndex: day.t,
        fillIndex: outcome.position.fillIndex, fillTime: bars[outcome.position.fillIndex].time,
        exitIndex: outcome.primary.exitIndex, exitTime: bars[outcome.primary.exitIndex].time, reason: outcome.primary.reason,
        r: outcome.r, rStress: outcome.rStress,
        features: { ...item.features, ...contextAt(day.t, item.side, day.atr) },
      });
      break;
    }
  }
  return [...kept, ...controls];
}

// ── Statistics ────────────────────────────────────────────────────────────────

const blockOf = (trade: Trade) => `${trade.symbol}:${new Date(trade.fillTime * 1_000).toISOString().slice(0, 7)}`;

function blocks(trades: readonly Trade[], value: (trade: Trade) => number): number[][] {
  const map = new Map<string, number[]>();
  for (const item of trades) map.set(blockOf(item), [...(map.get(blockOf(item)) ?? []), value(item)]);
  return [...map.values()];
}

/** Block-bootstrap distribution of the mean. */
function bootstrapMeans(groups: number[][], seed: number): number[] {
  const random = rng(seed);
  const out: number[] = [];
  for (let step = 0; step < PROTOCOL.bootstrap; step += 1) {
    let sum = 0;
    let count = 0;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[Math.floor(random() * groups.length)];
      for (const value of group) sum += value;
      count += group.length;
    }
    out.push(count ? sum / count : 0);
  }
  return out.sort((a, b) => a - b);
}

const quantile = (sorted: readonly number[], q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))];
const mean = (values: readonly number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : Number.NaN);
const f2 = (value: number) => (Number.isFinite(value) ? value.toFixed(3) : '—');
const pc = (value: number) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—');

export interface Summary { n: number; win: number; expectancy: number; lo: number; hi: number; p: number; pf: number; avgWin: number; avgLoss: number }

export function summarize(trades: readonly Trade[], value: (trade: Trade) => number, seed = 1): Summary {
  const values = trades.map(value);
  const wins = values.filter((item) => item > 0);
  const losses = values.filter((item) => item <= 0);
  const boot = bootstrapMeans(blocks(trades, value), seed);
  return {
    n: values.length,
    win: wins.length / values.length,
    expectancy: mean(values),
    lo: quantile(boot, 0.025),
    hi: quantile(boot, 0.975),
    p: boot.filter((item) => item <= 0).length / boot.length,
    pf: wins.reduce((s, v) => s + v, 0) / Math.abs(losses.reduce((s, v) => s + v, 0) || Number.NaN),
    avgWin: mean(wins),
    avgLoss: mean(losses),
  };
}

/** Edge = real − null, with independent block bootstraps of each side. */
function edge(real: readonly Trade[], control: readonly Trade[], value: (trade: Trade) => number) {
  const a = bootstrapMeans(blocks(real, value), 7);
  const b = bootstrapMeans(blocks(control, value), 13);
  const random = rng(99);
  const diff = a.map(() => a[Math.floor(random() * a.length)] - b[Math.floor(random() * b.length)]).sort((x, y) => x - y);
  return { edge: mean(real.map(value)) - mean(control.map(value)), lo: quantile(diff, 0.025), hi: quantile(diff, 0.975), p: diff.filter((item) => item <= 0).length / diff.length };
}

/** Daily portfolio of 1R per trade booked on the exit day; indicative Sharpe and drawdown. */
function portfolio(trades: readonly Trade[], value: (trade: Trade) => number, calendar: readonly number[]) {
  if (!trades.length) return { sharpe: Number.NaN, maxDd: Number.NaN, perYear: Number.NaN };
  const start = Math.min(...trades.map((item) => item.fillTime));
  const end = Math.max(...trades.map((item) => item.exitTime));
  const days = calendar.filter((day) => day >= start && day <= end);
  const pnl = new Map<number, number>();
  for (const item of trades) pnl.set(item.exitTime, (pnl.get(item.exitTime) ?? 0) + value(item));
  const series = days.map((day) => pnl.get(day) ?? 0);
  const m = mean(series);
  const sd = Math.sqrt(mean(series.map((v) => (v - m) ** 2)));
  let peak = 0;
  let equity = 0;
  let maxDd = 0;
  for (const v of series) { equity += v; peak = Math.max(peak, equity); maxDd = Math.min(maxDd, equity - peak); }
  return { sharpe: (m / sd) * Math.sqrt(252), maxDd, perYear: m * 252 };
}

function line(label: string, trades: readonly Trade[], value: (trade: Trade) => number): string {
  const real = trades.filter((item) => !item.control);
  const control = trades.filter((item) => item.control);
  const s = summarize(real, value);
  const c = summarize(control, value, 3);
  const e = edge(real, control, value);
  return `| ${label} | ${s.n} | ${pc(s.win)} | ${f2(s.avgWin)} / ${f2(s.avgLoss)} | ${f2(s.pf)} | **${f2(s.expectancy)}** [${f2(s.lo)}, ${f2(s.hi)}] | ${s.p.toFixed(4)} | ${f2(c.expectancy)} | ${f2(e.edge)} [${f2(e.lo)}, ${f2(e.hi)}] |`;
}

const HEAD = [
  '| slice | trades | win rate | avg win / loss (R) | profit factor | expectancy R [95% CI] | p (E≤0) | null E | edge vs null [95% CI] |',
  '|---|---|---|---|---|---|---|---|---|',
];

export function report(all: readonly Trade[], calendar: readonly number[]): string {
  const out: string[] = [];
  const unseen = all.filter((item) => item.tickerSplit === 'holdout' && item.period === 'test');
  const train = all.filter((item) => item.tickerSplit === 'tune' && item.period === 'train');
  const v2 = (item: Trade) => item.r['2'];

  out.push('## Primary: target 2R, 1× costs', ...HEAD);
  out.push(line('**UNSEEN holdout × 2022+**', unseen, v2), line('train (tune × pre-2022)', train, v2));
  out.push(line('tune tickers × 2022+', all.filter((i) => i.tickerSplit === 'tune' && i.period === 'test'), v2));
  out.push(line('holdout tickers × pre-2022', all.filter((i) => i.tickerSplit === 'holdout' && i.period === 'train'), v2));
  out.push('', '## UNSEEN by target and cost', ...HEAD);
  for (const key of ['1', '1.5', '2'] as const) {
    out.push(line(`target ${key}R`, unseen, (item) => item.r[key]));
    out.push(line(`target ${key}R · 2× costs`, unseen, (item) => item.rStress[key]));
  }
  out.push('', '## UNSEEN breakdown (2R)', ...HEAD);
  for (const side of ['long', 'short'] as const) out.push(line(side, unseen.filter((i) => i.side === side), v2));
  for (const sector of Object.keys(UNIVERSE)) out.push(line(sector, unseen.filter((i) => i.sector === sector), v2));
  const years = [...new Set(unseen.map((i) => new Date(i.fillTime * 1_000).getUTCFullYear()))].sort();
  for (const year of years) out.push(line(String(year), unseen.filter((i) => new Date(i.fillTime * 1_000).getUTCFullYear() === year), v2));

  const p = portfolio(unseen.filter((i) => !i.control), v2, calendar);
  const pn = portfolio(unseen.filter((i) => i.control), v2, calendar);
  out.push('', `Portfolio (UNSEEN, 1R per trade, indicative): Sharpe ${f2(p.sharpe)} · R/yr ${f2(p.perYear)} · max DD ${f2(p.maxDd)} R  |  null: Sharpe ${f2(pn.sharpe)}`);

  // Meta-model: fitted on train only; threshold = train top quintile.
  const features = Object.keys(train[0].features);
  const model = fitLogistic(train.filter((i) => !i.control), features, (i) => i.r['2'] > 0);
  const trainScores = train.filter((i) => !i.control).map((i) => predict(model, i)).sort((a, b) => a - b);
  const threshold = quantile(trainScores, 0.8);
  const unseenReal = unseen.filter((i) => !i.control);
  out.push('', `## Meta-model (logistic, train-only; threshold = train top 20% = P ${threshold.toFixed(3)}) · UNSEEN AUC ${f2(auc(unseenReal.map((i) => predict(model, i)), unseenReal.map((i) => i.r['2'] > 0)))}`, ...HEAD);
  out.push(line('UNSEEN selected (P ≥ threshold)', unseen.filter((i) => predict(model, i) >= threshold), v2));
  out.push(line('UNSEEN selected · 2× costs', unseen.filter((i) => predict(model, i) >= threshold), (i) => i.rStress['2']));
  out.push(line('UNSEEN rejected', unseen.filter((i) => predict(model, i) < threshold), v2));

  // Verdict on the pre-registered criteria (unfiltered signal).
  const real = unseen.filter((i) => !i.control);
  const s = summarize(real, v2);
  const e = edge(real, unseen.filter((i) => i.control), v2);
  const alpha = 0.05 / PROTOCOL.configurationsTried;
  const sectorsPositive = Object.keys(UNIVERSE).filter((sector) => mean(real.filter((i) => i.sector === sector).map(v2)) > 0).length;
  const yearsPositive = years.filter((year) => mean(real.filter((i) => new Date(i.fillTime * 1_000).getUTCFullYear() === year).map(v2)) > 0).length;
  const stress = mean(real.map((i) => i.rStress['2']));
  out.push('', '## Verdict (pre-registered, UNSEEN, 2R)',
    `- C1 expectancy CI lower bound > 0: ${s.lo > 0 ? 'PASS' : 'FAIL'} (${f2(s.lo)})`,
    `- C2 edge vs null CI lower bound > 0: ${e.lo > 0 ? 'PASS' : 'FAIL'} (${f2(e.lo)})`,
    `- C3 p < ${alpha.toFixed(4)} (Bonferroni, M=${PROTOCOL.configurationsTried}): ${s.p < alpha ? 'PASS' : 'FAIL'} (p=${s.p.toFixed(4)})`,
    `- C4 sectors positive ${sectorsPositive}/5, years positive ${yearsPositive}/${years.length}: ${sectorsPositive >= 4 && yearsPositive >= 3 ? 'PASS' : 'FAIL'}`,
    `- C5 expectancy at 2× costs > 0: ${stress > 0 ? 'PASS' : 'FAIL'} (${f2(stress)})`);
  return out.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const cacheDir = args.includes('--cache') ? args[args.indexOf('--cache') + 1] : join(tmpdir(), 'portkheaw-sr-backtest');
  const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  const universe = await loadUniverse(cacheDir);
  const trades: Trade[] = [];
  for (const item of universe) {
    trades.push(...tradeSymbol(item.symbol, item.sector, item.tickerSplit, item.bars));
    process.stderr.write(`${item.symbol} `);
  }
  process.stderr.write('\n');
  // Exits are keyed by bar time; align the calendar to the same bar times.
  const times = [...new Set(universe.flatMap((item) => item.bars.map((bar) => bar.time)))].sort((a, b) => a - b);
  console.log(report(trades, times));
  if (outFile) await writeFile(outFile, JSON.stringify(trades));
}

if (process.argv[1]?.includes('sr-zone-trade-test')) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
