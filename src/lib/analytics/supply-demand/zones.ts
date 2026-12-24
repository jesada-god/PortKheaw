/**
 * Institutional Supply & Demand zones.
 *
 * Two pure stages, so a live price tick never rebuilds geometry:
 *
 *  1. `detectSupplyDemandZones(bars)` — price-independent. Collects candidate
 *     zones from confirmed swing pivots (fractal, left/right window) and from
 *     Order Blocks (the last opposite candle before an impulse whose body exceeds
 *     1.5 × ATR and which leaves a Fair Value Gap). Each candidate is a
 *     wick-to-body band clamped to [0.25, 0.80] × ATR, candidates closer than
 *     0.5 × ATR are clustered into one box, and every box is then measured for
 *     touch / hold / break. Each test is judged against the edges that were
 *     KNOWN when it began, never against today's box: a box that later grew down
 *     to a new low would otherwise swallow the very close that broke it.
 *
 *  2. `classifySupplyDemandZones(detection, price, confluence)` — decides each
 *     box's role from the accepted price *every time* (low > price → supply,
 *     high < price → demand, straddling → active), tags flipped zones, scores
 *     confluence 0–100 and keeps the nearest few per side.
 *
 * Nothing is fetched, predicted or interpolated: every number is measured from
 * the bars passed in, and a confluence input the caller does not have simply
 * contributes nothing.
 */

import { atrWilder } from '../technical/calculations';
import type {
  ConfluenceTag,
  DetectedZone,
  SRZone,
  SupplyDemandConfig,
  SupplyDemandDetection,
  SupplyDemandResult,
  ZoneBar,
  ZoneConfluenceInput,
  ZoneOrigin,
  ZoneRole,
  ZoneScorePart,
  ZoneStrengthLabel,
} from './types';

export const DEFAULT_SUPPLY_DEMAND_CONFIG: SupplyDemandConfig = {
  pivotLeft: 5,
  pivotRight: 5,
  atrPeriod: 14,
  minThicknessAtr: 0.25,
  maxThicknessAtr: 0.8,
  mergeGapAtr: 0.5,
  maxMergedThicknessAtr: 1.5,
  impulseBodyAtr: 1.5,
  orderBlockLookback: 5,
  departureAtr: 2,
  departureBars: 5,
  touchCooldownBars: 3,
  validationBars: 3,
  maxPerSide: 3,
};

export const SUPPLY_DEMAND_METHODOLOGY =
  'โซนมาจาก Swing Pivot (fractal 5/5) และ Order Block ที่ตามด้วย Fair Value Gap · ความหนาใช้ไส้–ตัวเทียน '
  + 'และบีบให้อยู่ระหว่าง 0.25–0.80 × ATR(14) · โซนที่ห่างกันไม่ถึง 0.5 × ATR ถูกยุบรวมเป็นกล่องเดียว · '
  + 'ฝั่งรับ/ต้านตัดสินจากราคาปัจจุบันทุกครั้ง · ป้าย (Fresh, Order Block, FVG, VPVR, Options Wall) บอกที่มาของโซน '
  + 'ไม่ได้บอกความแข็งแรง: backtest แบบไม่รู้อนาคตกับหุ้น 50 ตัวไม่พบว่าโซนที่มีป้ายมากกว่าเด้งบ่อยกว่า '
  + 'จึงไม่แสดงคะแนนความแข็งแรง';

const round = (value: number, digits = 4): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

interface Candidate {
  origin: ZoneOrigin;
  low: number;
  high: number;
  index: number;
  /** The bar whose close confirms this candidate; before it, nobody knew. */
  confirmedIndex: number;
  orderBlock: boolean;
  strongDeparture: boolean;
}

interface Cluster {
  low: number;
  high: number;
  candidates: Candidate[];
}

function validBars(bars: readonly ZoneBar[]): boolean {
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (![bar.time, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)) return false;
    if (bar.high < bar.low || bar.low <= 0) return false;
    if (index > 0 && bar.time <= bars[index - 1].time) return false;
  }
  return true;
}

function atrSeries(bars: readonly ZoneBar[], period: number): Array<number | null> {
  return atrWilder(bars.map((bar) => ({
    date: new Date(bar.time * 1_000).toISOString(),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: null,
  })), period);
}

/**
 * Wick-to-body band, anchored on the wick extreme and clamped in ATR. Demand
 * keeps its low (the real rejection) and resizes upward; supply keeps its high
 * and resizes downward, so a clamp never moves the price that actually traded.
 */
function candleBand(bar: ZoneBar, origin: ZoneOrigin, atr: number, config: SupplyDemandConfig): { low: number; high: number } {
  const minimum = atr * config.minThicknessAtr;
  const maximum = atr * config.maxThicknessAtr;
  if (origin === 'demand') {
    const raw = Math.min(bar.open, bar.close) - bar.low;
    const thickness = Math.min(Math.max(raw, minimum), maximum);
    return { low: bar.low, high: bar.low + thickness };
  }
  const raw = bar.high - Math.max(bar.open, bar.close);
  const thickness = Math.min(Math.max(raw, minimum), maximum);
  return { low: bar.high - thickness, high: bar.high };
}

function departedStrongly(bars: readonly ZoneBar[], index: number, origin: ZoneOrigin, band: { low: number; high: number }, atr: number, config: SupplyDemandConfig): boolean {
  const end = Math.min(bars.length - 1, index + config.departureBars);
  for (let step = index + 1; step <= end; step += 1) {
    const move = origin === 'demand' ? bars[step].high - band.high : band.low - bars[step].low;
    if (move > atr * config.departureAtr) return true;
  }
  return false;
}

function atrAt(atr: readonly (number | null)[], index: number, fallback: number): number {
  for (let step = index; step >= 0; step -= 1) {
    const value = atr[step];
    if (value != null && Number.isFinite(value) && value > 0) return value;
  }
  return fallback;
}

function swingCandidates(bars: readonly ZoneBar[], atr: readonly (number | null)[], fallbackAtr: number, config: SupplyDemandConfig): Candidate[] {
  const candidates: Candidate[] = [];
  // A swing at `index` exists only once its right-hand window has closed.
  for (let index = config.pivotLeft; index + config.pivotRight < bars.length; index += 1) {
    const bar = bars[index];
    let isHigh = true;
    let isLow = true;
    for (let step = index - config.pivotLeft; step <= index + config.pivotRight; step += 1) {
      if (step === index) continue;
      if (bars[step].high >= bar.high) isHigh = false;
      if (bars[step].low <= bar.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    const localAtr = atrAt(atr, index, fallbackAtr);
    for (const origin of [isHigh ? 'supply' : null, isLow ? 'demand' : null] as const) {
      if (!origin) continue;
      const band = candleBand(bar, origin, localAtr, config);
      candidates.push({
        origin,
        ...band,
        index,
        confirmedIndex: index + config.pivotRight,
        orderBlock: false,
        strongDeparture: departedStrongly(bars, index, origin, band, localAtr, config),
      });
    }
  }
  return candidates;
}

/**
 * Order Block: the last opposite-coloured candle before an impulse candle whose
 * body is larger than `impulseBodyAtr` × ATR, and only when that impulse left a
 * Fair Value Gap (bar after the impulse does not overlap the bar before it).
 */
function orderBlockCandidates(bars: readonly ZoneBar[], atr: readonly (number | null)[], fallbackAtr: number, config: SupplyDemandConfig): Candidate[] {
  const candidates: Candidate[] = [];
  for (let index = 1; index + 1 < bars.length; index += 1) {
    const impulse = bars[index];
    const reference = atrAt(atr, index - 1, fallbackAtr);
    const body = Math.abs(impulse.close - impulse.open);
    if (body <= reference * config.impulseBodyAtr) continue;
    const bullish = impulse.close > impulse.open;
    const gap = bullish
      ? bars[index + 1].low > bars[index - 1].high
      : bars[index + 1].high < bars[index - 1].low;
    if (!gap) continue;
    for (let step = index - 1; step >= Math.max(0, index - config.orderBlockLookback); step -= 1) {
      const candle = bars[step];
      const opposite = bullish ? candle.close < candle.open : candle.close > candle.open;
      if (!opposite) continue;
      const origin: ZoneOrigin = bullish ? 'demand' : 'supply';
      const localAtr = atrAt(atr, step, fallbackAtr);
      const band = candleBand(candle, origin, localAtr, config);
      candidates.push({
        origin,
        ...band,
        index: step,
        // The gap needs the bar after the impulse.
        confirmedIndex: index + 1,
        orderBlock: true,
        strongDeparture: departedStrongly(bars, step, origin, band, localAtr, config),
      });
      break;
    }
  }
  return candidates;
}

/**
 * Sort by price and collapse neighbours closer than `mergeGapAtr` × ATR into one
 * box. A merge that would exceed `maxMergedThicknessAtr` is refused; if the two
 * still overlap, the newcomer is trimmed to start at the existing box's top, or
 * absorbed when the trimmed remainder would be thinner than the minimum.
 */
function clusterCandidates(candidates: readonly Candidate[], atr: number, config: SupplyDemandConfig): Cluster[] {
  const gapLimit = atr * config.mergeGapAtr;
  const heightLimit = atr * config.maxMergedThicknessAtr;
  const minimum = atr * config.minThicknessAtr;
  const clusters: Cluster[] = [];
  const sorted = [...candidates].sort((left, right) => left.low - right.low || left.high - right.high || left.index - right.index);
  for (const candidate of sorted) {
    const previous = clusters.at(-1);
    if (!previous) {
      clusters.push({ low: candidate.low, high: candidate.high, candidates: [candidate] });
      continue;
    }
    const gap = candidate.low - previous.high;
    const mergedHigh = Math.max(previous.high, candidate.high);
    if (gap <= gapLimit && mergedHigh - previous.low <= heightLimit) {
      previous.high = mergedHigh;
      previous.candidates.push(candidate);
      continue;
    }
    if (gap < 0) {
      if (candidate.high - previous.high < minimum) {
        previous.candidates.push(candidate);
        continue;
      }
      clusters.push({ low: previous.high, high: candidate.high, candidates: [candidate] });
      continue;
    }
    clusters.push({ low: candidate.low, high: candidate.high, candidates: [candidate] });
  }
  return clusters;
}

interface TouchStatistics {
  touches: number;
  held: number;
  broken: number;
  /** 1 while the newest test is still inside its validation window. */
  pending: number;
  lastInsideIndex: number | null;
}

/**
 * Touch / hold / break, point in time.
 *
 * At every bar the box is the union of the cluster's candidates confirmed by an
 * EARLIER bar, so a reader standing on that day could have drawn it. A test
 * freezes the edges it started with and is judged by them to the end; counting
 * starts only once the first candidate is confirmed.
 *
 * A touch is a bar overlapping the box after price has left it (and the
 * cooldown has elapsed), approached from the side the previous close sat on.
 * From above it is a support test: a close below the box is a break, a close
 * back above it a hold. From below the reverse. A break is a confirmed close
 * and counts as soon as it happens; a hold needs its full validation window, so
 * a still-forming outcome is `pending`, never booked as a success or a failure.
 *
 * `lastInsideIndex` is the last bar that traded inside the box as drawn today —
 * the end of the visit, not the day it began.
 */
function measureTouches(bars: readonly ZoneBar[], cluster: Cluster, config: SupplyDemandConfig): TouchStatistics {
  const byConfirmation = [...cluster.candidates].sort((left, right) => left.confirmedIndex - right.confirmedIndex);
  const createdIndex = Math.min(...cluster.candidates.map((candidate) => candidate.index));
  let touches = 0;
  let held = 0;
  let broken = 0;
  let pending = 0;
  let lastInsideIndex: number | null = null;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  let known = 0;
  let leftZone = false;
  let lastInteraction = Number.NEGATIVE_INFINITY;
  for (let index = createdIndex + 1; index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar.low <= cluster.high && bar.high >= cluster.low) lastInsideIndex = index;
    while (known < byConfirmation.length && byConfirmation[known].confirmedIndex < index) {
      low = Math.min(low, byConfirmation[known].low);
      high = Math.max(high, byConfirmation[known].high);
      known += 1;
    }
    if (known === 0) {
      // Not a zone yet, but price may already have walked away from its candle.
      const origin = byConfirmation[0];
      if (index > origin.index && (bar.low > origin.high || bar.high < origin.low)) leftZone = true;
      continue;
    }
    const overlaps = bar.low <= high && bar.high >= low;
    if (!overlaps) { leftZone = true; continue; }
    if (!leftZone || index - lastInteraction < config.touchCooldownBars) continue;
    const previousClose = bars[index - 1].close;
    const approach = previousClose > high ? 'above' : previousClose < low ? 'below' : null;
    if (!approach) continue;
    touches += 1;
    lastInteraction = index;
    leftZone = false;
    const end = index + config.validationBars;
    let outcome: 'hold' | 'break' | null = null;
    for (let step = index; step <= Math.min(end, bars.length - 1); step += 1) {
      const close = bars[step].close;
      const broke = approach === 'above' ? close < low : close > high;
      if (broke) { outcome = 'break'; break; }
      const rejected = approach === 'above' ? close > high : close < low;
      if (rejected && end < bars.length) outcome = 'hold';
    }
    if (outcome === 'break') broken += 1;
    else if (outcome === 'hold') held += 1;
    else if (end >= bars.length) pending = 1;
  }
  return { touches, held, broken, pending, lastInsideIndex: touches > 0 ? lastInsideIndex : null };
}

export function detectSupplyDemandZones(
  bars: readonly ZoneBar[],
  overrides: Partial<SupplyDemandConfig> = {},
): SupplyDemandDetection {
  const config = { ...DEFAULT_SUPPLY_DEMAND_CONFIG, ...overrides };
  const minimum = Math.max(config.atrPeriod + 1, config.pivotLeft + config.pivotRight + 1);
  if (!bars.length) return { status: 'unavailable', reason: 'ไม่มีข้อมูลแท่งเทียน', dataPoints: 0 };
  if (!validBars(bars)) return { status: 'unavailable', reason: 'ข้อมูลแท่งเทียนไม่ผ่านการตรวจสอบ', dataPoints: bars.length };
  if (bars.length < minimum) {
    return { status: 'unavailable', reason: `ต้องมีแท่งเทียนที่ปิดแล้วอย่างน้อย ${minimum} แท่ง แต่มี ${bars.length} แท่ง`, dataPoints: bars.length };
  }

  const atr = atrSeries(bars, config.atrPeriod);
  const latestAtr = atrAt(atr, bars.length - 1, Math.abs(bars.at(-1)!.close) * 0.01);
  const candidates = [
    ...swingCandidates(bars, atr, latestAtr, config),
    ...orderBlockCandidates(bars, atr, latestAtr, config),
  ];
  if (!candidates.length) {
    return { status: 'unavailable', reason: 'ยังไม่พบ Swing Pivot หรือ Order Block ที่ยืนยันแล้วในช่วงข้อมูลนี้', dataPoints: bars.length };
  }

  const zones = clusterCandidates(candidates, latestAtr, config).map((cluster): DetectedZone => {
    const createdIndex = Math.min(...cluster.candidates.map((candidate) => candidate.index));
    const demandVotes = cluster.candidates.filter((candidate) => candidate.origin === 'demand').length;
    const supplyVotes = cluster.candidates.length - demandVotes;
    const latest = cluster.candidates.reduce((best, candidate) => (candidate.index > best.index ? candidate : best));
    // Majority decides where the box was born; a tie goes to the newest reaction.
    const origin: ZoneOrigin = demandVotes === supplyVotes ? latest.origin : demandVotes > supplyVotes ? 'demand' : 'supply';
    const statistics = measureTouches(bars, cluster, config);
    const low = round(cluster.low);
    const high = round(cluster.high);
    return {
      id: `${origin}-${bars[createdIndex].time}-${low}-${high}`,
      origin,
      low,
      high,
      createdIndex,
      createdTime: bars[createdIndex].time,
      touches: statistics.touches,
      heldCount: statistics.held,
      brokenCount: statistics.broken,
      pendingCount: statistics.pending,
      lastTestedTime: statistics.lastInsideIndex == null ? null : bars[statistics.lastInsideIndex].time,
      hasOrderBlock: cluster.candidates.some((candidate) => candidate.orderBlock),
      strongDeparture: cluster.candidates.some((candidate) => candidate.strongDeparture),
      mergedCount: cluster.candidates.length,
    };
  });
  return { status: 'available', atr: latestAtr, zones, dataPoints: bars.length };
}

export function zoneRole(low: number, high: number, price: number): ZoneRole {
  if (low > price) return 'supply';
  if (high < price) return 'demand';
  return 'active';
}

/** Signed % to the edge facing the price: positive above, negative below, 0 inside. */
export function zoneDistancePct(low: number, high: number, price: number): number {
  if (low > price) return round(((low - price) / price) * 100);
  if (high < price) return round(((high - price) / price) * 100);
  return 0;
}

export function strengthLabelFor(score: number): ZoneStrengthLabel {
  if (score >= 80) return 'แข็งแรงมาก';
  if (score >= 70) return 'แข็งแรง';
  if (score >= 50) return 'ปานกลาง';
  return 'อ่อนแอ';
}

function distanceToZone(price: number, low: number, high: number): number {
  if (price >= low && price <= high) return 0;
  return Math.min(Math.abs(price - low), Math.abs(price - high));
}

function scoreZone(zone: DetectedZone, atr: number, confluence: ZoneConfluenceInput): { score: number; parts: ZoneScorePart[]; tags: ConfluenceTag[] } {
  const parts: ZoneScorePart[] = [{ id: 'base', label: 'คะแนนฐาน', points: 30 }];
  const tags: ConfluenceTag[] = [];

  if (zone.touches === 0) parts.push({ id: 'freshness', label: 'ยังไม่ถูกทดสอบ (Fresh)', points: 20 });
  else if (zone.touches <= 2) parts.push({ id: 'freshness', label: `ทดสอบแล้ว ${zone.touches} ครั้ง`, points: 10 });
  else if (zone.touches > 3) parts.push({ id: 'freshness', label: `ทดสอบบ่อย ${zone.touches} ครั้ง (เปราะ)`, points: -5 });

  const resolved = zone.heldCount + zone.brokenCount;
  if (resolved >= 2) {
    const rate = zone.heldCount / resolved;
    if (rate >= 0.6) parts.push({ id: 'hold-rate', label: `รับ/ต้านอยู่ ${Math.round(rate * 100)}%`, points: 10 });
    else if (rate <= 1 / 3) parts.push({ id: 'hold-rate', label: `ถูกทะลุบ่อย (${Math.round(rate * 100)}% อยู่)`, points: -10 });
  }

  if (zone.hasOrderBlock) {
    tags.push('OB', 'FVG');
    parts.push({ id: 'order-block', label: 'Order Block + FVG', points: 15 });
  }
  if (zone.strongDeparture) parts.push({ id: 'departure', label: 'ดีดออกจากโซนแรง (> 2 ATR)', points: 10 });

  const profile = confluence.volumeProfile;
  if (profile) {
    const pocInside = Number.isFinite(profile.poc) && profile.poc >= zone.low && profile.poc <= zone.high;
    const hvnOverlap = profile.hvn.some((node) => node.priceLow <= zone.high && node.priceHigh >= zone.low);
    if (pocInside) tags.push('POC');
    if (hvnOverlap) tags.push('VPVR_HVN');
    if (pocInside || hvnOverlap) parts.push({ id: 'vpvr', label: pocInside ? 'ทับ POC ของ VPVR' : 'ทับ High Volume Node', points: 15 });
  }

  const walls = confluence.optionWalls;
  if (walls) {
    const near = (price: number | null | undefined) => price != null && Number.isFinite(price) && distanceToZone(price, zone.low, zone.high) <= atr;
    const hits: Array<[ConfluenceTag, string]> = [];
    if (near(walls.callWall)) hits.push(['CALL_WALL', 'Call Wall']);
    if (near(walls.putWall)) hits.push(['PUT_WALL', 'Put Wall']);
    if (near(walls.maxPain)) hits.push(['MAX_PAIN', 'Max Pain']);
    if (hits.length) {
      tags.push(...hits.map(([tag]) => tag));
      parts.push({ id: 'options', label: `ใกล้ ${hits.map(([, name]) => name).join(' / ')} (±1 ATR)`, points: 15 });
    }
  }

  const total = parts.reduce((sum, part) => sum + part.points, 0);
  return { score: Math.round(Math.min(100, Math.max(0, total))), parts, tags };
}

/** Held fewer than half of its finished tests. An untested zone is not weak, only unknown. */
export function isWeakZone(zone: { touches: number; pendingCount: number; heldCount: number }): boolean {
  const finished = zone.touches - zone.pendingCount;
  return finished > 0 && zone.heldCount * 2 < finished;
}

export function classifySupplyDemandZones(
  detection: SupplyDemandDetection,
  currentPrice: number | null | undefined,
  confluence: ZoneConfluenceInput = {},
  overrides: Partial<SupplyDemandConfig> = {},
): SupplyDemandResult {
  if (detection.status === 'unavailable') return { status: 'unavailable', reason: detection.reason };
  if (currentPrice == null || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return { status: 'unavailable', reason: 'ยังไม่มีราคาปัจจุบันสำหรับจัดฝั่งโซน' };
  }
  const config = { ...DEFAULT_SUPPLY_DEMAND_CONFIG, ...overrides };

  const scored = detection.zones.map((zone) => {
    const role = zoneRole(zone.low, zone.high, currentPrice);
    // Born on one side, now on the other: price closed through it.
    const isFlipped = (role === 'supply' && zone.origin === 'demand') || (role === 'demand' && zone.origin === 'supply');
    const { score, parts, tags } = scoreZone(zone, detection.atr, confluence);
    // Out of every finished visit, like the counts beside it. A visit that ended
    // neither way is not a hold.
    const finished = zone.touches - zone.pendingCount;
    const result: SRZone = {
      id: zone.id,
      role,
      origin: zone.origin,
      rank: 0,
      low: zone.low,
      high: zone.high,
      mid: round((zone.low + zone.high) / 2),
      distancePct: zoneDistancePct(zone.low, zone.high, currentPrice),
      score,
      strengthLabel: strengthLabelFor(score),
      touches: zone.touches,
      heldCount: zone.heldCount,
      brokenCount: zone.brokenCount,
      pendingCount: zone.pendingCount,
      holdRatePct: finished > 0 ? round((zone.heldCount / finished) * 100, 1) : null,
      lastTestedDate: zone.lastTestedTime == null ? null : new Date(zone.lastTestedTime * 1_000).toISOString(),
      createdDate: new Date(zone.createdTime * 1_000).toISOString(),
      confluences: isFlipped ? ['FLIP', ...tags] : tags,
      isFresh: zone.touches === 0,
      isFlipped,
      mergedCount: zone.mergedCount,
      scoreBreakdown: parts,
    };
    return result;
  });

  const supply = scored
    .filter((zone) => zone.role === 'supply')
    .sort((left, right) => left.low - right.low || right.score - left.score)
    .slice(0, config.maxPerSide)
    .map((zone, index) => ({ ...zone, rank: index + 1 }));
  const demand = scored
    .filter((zone) => zone.role === 'demand')
    .sort((left, right) => right.high - left.high || right.score - left.score)
    .slice(0, config.maxPerSide)
    .map((zone, index) => ({ ...zone, rank: index + 1 }));
  const activeCandidates = scored.filter((zone) => zone.role === 'active').sort((left, right) => right.score - left.score);
  const active = activeCandidates.length ? { ...activeCandidates[0], rank: 1 } : null;

  if (!supply.length && !demand.length && !active) {
    return { status: 'unavailable', reason: 'ไม่พบโซนรับ–ต้านรอบราคาปัจจุบัน' };
  }
  return {
    status: 'available',
    currentPrice,
    atr: detection.atr,
    zones: [...[...supply].reverse(), ...(active ? [active] : []), ...demand],
    supply,
    demand,
    active,
    methodology: SUPPLY_DEMAND_METHODOLOGY,
  };
}
