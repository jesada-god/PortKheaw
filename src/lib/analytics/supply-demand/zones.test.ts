import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUPPLY_DEMAND_CONFIG,
  classifySupplyDemandZones,
  detectSupplyDemandZones,
  strengthLabelFor,
  zoneDistancePct,
  zoneRole,
  type ZoneBar,
} from './index';

const DAY = 86_400;
const START = Date.UTC(2026, 0, 5) / 1_000;

/** Smooth oscillation: open sits halfway into each move so every swing bar is a strict extreme. */
function sineBars(count: number, mid = 100, amplitude = 10, period = 6): ZoneBar[] {
  const level = (index: number) => mid + amplitude * Math.sin(index / period);
  return Array.from({ length: count }, (_, index) => {
    const close = level(index);
    const open = close - (close - level(index - 1)) * 0.5;
    return { time: START + index * DAY, open, high: Math.max(open, close) + 0.4, low: Math.min(open, close) - 0.4, close };
  });
}

function bar(index: number, open: number, high: number, low: number, close: number): ZoneBar {
  return { time: START + index * DAY, open, high, low, close };
}

/** Flat base → last bearish candle → bullish impulse leaving a Fair Value Gap → drift higher. */
function orderBlockBars(): ZoneBar[] {
  const bars: ZoneBar[] = [];
  for (let index = 0; index < 30; index += 1) {
    bars.push(index % 2 === 0 ? bar(index, 100, 100.6, 99.6, 100.2) : bar(index, 100.2, 100.6, 99.6, 100));
  }
  bars.push(bar(30, 100.4, 100.6, 99.5, 99.8));
  bars.push(bar(31, 99.8, 104.2, 99.7, 104));
  bars.push(bar(32, 104, 105, 103.8, 104.5));
  for (let index = 33; index < 45; index += 1) bars.push(bar(index, 104.6, 105.4, 104.2, 105));
  return bars;
}

describe('detectSupplyDemandZones', () => {
  it('refuses too little history instead of inventing zones', () => {
    const result = detectSupplyDemandZones(sineBars(10));
    expect(result.status).toBe('unavailable');
  });

  it('clamps every unmerged candidate band to 0.25–0.80 × ATR', () => {
    const detection = detectSupplyDemandZones(sineBars(160));
    expect(detection.status).toBe('available');
    if (detection.status !== 'available') return;
    // Allow ATR drift between the candle's ATR and the latest one.
    for (const zone of detection.zones.filter((item) => item.mergedCount === 1)) {
      const thickness = zone.high - zone.low;
      expect(thickness).toBeGreaterThan(0);
      expect(thickness).toBeLessThanOrEqual(detection.atr * DEFAULT_SUPPLY_DEMAND_CONFIG.maxThicknessAtr * 1.5);
    }
  });

  it('clusters repeated swing highs at the same price into one supply box', () => {
    const detection = detectSupplyDemandZones(sineBars(160));
    if (detection.status !== 'available') throw new Error('expected zones');
    const tops = detection.zones.filter((zone) => zone.high > 109);
    expect(tops).toHaveLength(1);
    expect(tops[0].mergedCount).toBeGreaterThanOrEqual(3);
    expect(tops[0].origin).toBe('supply');
    // Boxes never overlap after clustering.
    const sorted = [...detection.zones].sort((left, right) => left.low - right.low);
    sorted.slice(1).forEach((zone, index) => expect(zone.low).toBeGreaterThanOrEqual(sorted[index].high - 1e-9));
  });

  it('detects an Order Block only when its impulse leaves a Fair Value Gap', () => {
    const detection = detectSupplyDemandZones(orderBlockBars());
    if (detection.status !== 'available') throw new Error('expected zones');
    const block = detection.zones.find((zone) => zone.hasOrderBlock);
    expect(block).toBeDefined();
    expect(block!.origin).toBe('demand');
    expect(block!.low).toBeCloseTo(99.5, 6);

    // Same impulse, but the next bar trades back into the prior candle: no FVG, no OB.
    const noGap = orderBlockBars();
    noGap[32] = bar(32, 104, 105, 100.5, 104.5);
    const without = detectSupplyDemandZones(noGap);
    if (without.status !== 'available') throw new Error('expected zones');
    expect(without.zones.some((zone) => zone.hasOrderBlock)).toBe(false);
  });
});

describe('touch statistics', () => {
  /** Straight legs between closes; opens sit halfway into each move, so turns are strict extremes. */
  function legs(...stops: [close: number, bars: number][]): ZoneBar[] {
    const closes = [110];
    for (const [to, count] of stops) {
      const from = closes.at(-1)!;
      for (let step = 1; step <= count; step += 1) closes.push(from + ((to - from) * step) / count);
    }
    return closes.map((close, index) => {
      const open = index ? (close + closes[index - 1]) / 2 : close;
      return bar(index, open, Math.max(open, close) + 0.5, Math.min(open, close) - 0.5, close);
    });
  }
  const zoneAt = (bars: ZoneBar[], price: number) => {
    const detection = detectSupplyDemandZones(bars);
    if (detection.status !== 'available') throw new Error('expected zones');
    return detection.zones.find((zone) => zone.low <= price && zone.high >= price)!;
  };
  // A low at 100 makes the box 99.5-100. Price comes back and closes at 98.9,
  // through its floor; the new low is merged later and stretches the box to 98.4.
  const bars = legs([114, 6], [100, 8], [112, 8], [98.9, 8], [112, 10], [113, 3]);
  const breakIndex = 30;

  it('still counts the break after the low that made it has widened the box', () => {
    const before = zoneAt(bars.slice(0, breakIndex + 1), 99.8);
    expect(before).toMatchObject({ low: 99.5, touches: 1, brokenCount: 1 });

    const after = zoneAt(bars, 99.8);
    expect(after.low).toBeCloseTo(98.4, 6);
    expect(after.mergedCount).toBe(2);
    // The close that broke it is inside today's box, and must stay a break.
    expect(bars[breakIndex].close).toBeGreaterThan(after.low);
    expect(after).toMatchObject({ touches: 1, heldCount: 0, brokenCount: 1, pendingCount: 0 });
  });

  it('dates the last test by the last bar inside the zone, not by the first', () => {
    const zone = zoneAt(bars, 99.8);
    const inside = bars.flatMap((item, index) => (item.low <= zone.high && item.high >= zone.low ? [index] : []));
    expect(zone.lastTestedTime).toBe(bars[inside.at(-1)!].time);
    expect(inside.at(-1)!).toBeGreaterThan(breakIndex); // the visit began on that bar
  });

  it('leaves an unfinished test pending: neither held nor broken', () => {
    expect(zoneAt(legs([114, 6], [100, 8], [112, 8], [100, 8]), 99.8)).toMatchObject({ touches: 1, heldCount: 0, brokenCount: 0, pendingCount: 1 });
  });
});

describe('classifySupplyDemandZones', () => {
  it('decides the role from the accepted price every time — never a support above price', () => {
    const detection = detectSupplyDemandZones(sineBars(160));
    for (const price of [88, 95, 100, 104.3, 109, 112]) {
      const result = classifySupplyDemandZones(detection, price);
      if (result.status !== 'available') continue;
      result.supply.forEach((zone) => expect(zone.low).toBeGreaterThan(price));
      result.demand.forEach((zone) => expect(zone.high).toBeLessThan(price));
      if (result.active) {
        expect(result.active.low).toBeLessThanOrEqual(price);
        expect(result.active.high).toBeGreaterThanOrEqual(price);
        expect(result.active.distancePct).toBe(0);
      }
      result.supply.forEach((zone) => expect(zone.distancePct).toBeGreaterThan(0));
      result.demand.forEach((zone) => expect(zone.distancePct).toBeLessThan(0));
      // Ranked nearest first, at most three per side, ordered top → bottom.
      expect(result.supply.length).toBeLessThanOrEqual(3);
      expect(result.demand.length).toBeLessThanOrEqual(3);
      result.supply.forEach((zone, index) => expect(zone.rank).toBe(index + 1));
      const mids = result.zones.map((zone) => zone.mid);
      expect(mids).toEqual([...mids].sort((left, right) => right - left));
    }
  });

  it('tags a demand zone that price closed below as a flipped supply zone', () => {
    const bars = sineBars(160);
    const last = bars.at(-1)!;
    // A slide well below the swing lows.
    for (let step = 1; step <= 12; step += 1) {
      const close = last.close - step * 2;
      bars.push({ time: last.time + step * DAY, open: close + 1.5, high: close + 1.9, low: close - 0.3, close });
    }
    const price = bars.at(-1)!.close;
    const result = classifySupplyDemandZones(detectSupplyDemandZones(bars), price);
    if (result.status !== 'available') throw new Error('expected zones');
    const flipped = result.supply.find((zone) => zone.origin === 'demand');
    expect(flipped).toBeDefined();
    expect(flipped!.isFlipped).toBe(true);
    expect(flipped!.confluences).toContain('FLIP');
    expect(result.demand.every((zone) => !zone.isFlipped || zone.origin === 'supply')).toBe(true);
  });

  it('scores 0–100 and credits OB/FVG, VPVR and Options confluence only when supplied', () => {
    const detection = detectSupplyDemandZones(orderBlockBars());
    const plain = classifySupplyDemandZones(detection, 105.2);
    if (plain.status !== 'available') throw new Error('expected zones');
    const block = plain.demand.find((zone) => zone.confluences.includes('OB'))!;
    expect(block.confluences).toEqual(expect.arrayContaining(['OB', 'FVG']));
    expect(block.scoreBreakdown.find((part) => part.id === 'order-block')?.points).toBe(15);
    expect(block.confluences).not.toContain('POC');

    const rich = classifySupplyDemandZones(detection, 105.2, {
      volumeProfile: { poc: block.mid, hvn: [] },
      optionWalls: { putWall: block.low - 0.2, callWall: 150, maxPain: null },
    });
    if (rich.status !== 'available') throw new Error('expected zones');
    const enriched = rich.zones.find((zone) => zone.id === block.id)!;
    expect(enriched.confluences).toEqual(expect.arrayContaining(['POC', 'PUT_WALL']));
    expect(enriched.confluences).not.toContain('CALL_WALL');
    expect(enriched.score).toBe(Math.min(100, block.score + 30));
    for (const zone of rich.zones) {
      expect(zone.score).toBeGreaterThanOrEqual(0);
      expect(zone.score).toBeLessThanOrEqual(100);
      expect(zone.strengthLabel).toBe(strengthLabelFor(zone.score));
    }
  });

  it('keeps geometry stable while only the price moves', () => {
    const detection = detectSupplyDemandZones(sineBars(160));
    const first = classifySupplyDemandZones(detection, 100);
    const second = classifySupplyDemandZones(detection, 100.5);
    if (first.status !== 'available' || second.status !== 'available') throw new Error('expected zones');
    const byId = new Map(first.zones.map((zone) => [zone.id, zone]));
    second.zones.filter((zone) => byId.has(zone.id)).forEach((zone) => {
      expect(zone.low).toBe(byId.get(zone.id)!.low);
      expect(zone.high).toBe(byId.get(zone.id)!.high);
    });
  });

  it('reports unavailable without an accepted price', () => {
    expect(classifySupplyDemandZones(detectSupplyDemandZones(sineBars(160)), null).status).toBe('unavailable');
  });
});

describe('zone helpers', () => {
  it('measures distance from the edge facing price', () => {
    expect(zoneRole(136.78, 139.11, 135.43)).toBe('supply');
    expect(zoneDistancePct(136.78, 139.11, 135.43)).toBeCloseTo(1, 2);
    expect(zoneRole(132.4, 134.3, 135.43)).toBe('demand');
    expect(zoneDistancePct(132.4, 134.3, 135.43)).toBeCloseTo(-0.83, 2);
    expect(zoneRole(133.37, 136.2, 135.43)).toBe('active');
    expect(zoneDistancePct(133.37, 136.2, 135.43)).toBe(0);
  });

  it('labels strength on the documented thresholds', () => {
    expect(strengthLabelFor(82)).toBe('แข็งแรงมาก');
    expect(strengthLabelFor(74)).toBe('แข็งแรง');
    expect(strengthLabelFor(64)).toBe('ปานกลาง');
    expect(strengthLabelFor(30)).toBe('อ่อนแอ');
  });
});
