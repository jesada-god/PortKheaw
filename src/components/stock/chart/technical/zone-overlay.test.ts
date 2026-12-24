import { describe, expect, it } from 'vitest';
import { buildZoneTradePlan, type SRZone } from '@/src/lib/analytics/supply-demand';
import { money, scalePlan, scaleRow } from './price-scale';
import { WEAK_ZONE_OPACITY, ZONE_OPACITY, buildPlanOverlay, buildZoneOverlay, zoneChartLabel } from './zone-overlay';

function zone(overrides: Partial<SRZone>): SRZone {
  return {
    id: 'z', role: 'supply', origin: 'supply', rank: 1, low: 144.85, high: 150.59, mid: 147.72, distancePct: 6.96,
    score: 82, strengthLabel: 'แข็งแรงมาก', touches: 2, heldCount: 1, brokenCount: 1, pendingCount: 0, holdRatePct: 50,
    lastTestedDate: null, createdDate: '2026-12-01T00:00:00.000Z', confluences: [], isFresh: false, isFlipped: false,
    mergedCount: 1, scoreBreakdown: [],
    ...overrides,
  };
}

const colors = { negative: '#f87171', positive: '#34d399' };

describe('prices written in baht', () => {
  it('converts what a zone label says, never where the zone is drawn', () => {
    const { bands, labels } = buildZoneOverlay({ zones: [zone({})], highlightedId: null, precision: 2, scale: 32, colors, showWeakness: true });
    expect(labels[0]!.label).toContain('4,635.20–4,818.88');
    expect(labels[0]!.price).toBe(147.72);
    expect(bands[0]).toMatchObject({ low: 144.85, high: 150.59 });
  });

  it('converts a plan\'s prices and leaves its percentages and reward-to-risk alone', () => {
    const plan = buildZoneTradePlan([
      zone({ id: 'd', role: 'demand', origin: 'demand', low: 95, high: 100, mid: 97.5 }),
      zone({ id: 's', low: 130, high: 135, mid: 132.5 }),
    ], 105, 2);
    if (plan.status !== 'ready') throw new Error(plan.reason);
    const baht = scalePlan(plan, 32);
    if (baht.status !== 'ready') throw new Error(baht.reason);
    expect(baht.entry).toBe(plan.entry * 32);
    expect(baht.stop).toBe(plan.stop * 32);
    expect(baht.targets[0]).toEqual({ ...plan.targets[0], price: plan.targets[0]!.price * 32 });
    expect(baht).toMatchObject({ rr: plan.rr, riskPct: plan.riskPct, minRr: plan.minRr });
    expect(baht.holder.takeProfitPct).toBe(plan.holder.takeProfitPct);
    expect(scalePlan(plan, 1)).toBe(plan);
    expect(scaleRow({ low: 1, high: 2, distancePct: 5 }, 10)).toEqual({ low: 10, high: 20, distancePct: 5 });
  });

  it('writes money with commas, and four decimals under one', () => {
    expect(money(4635.2, '฿')).toBe('฿4,635.20');
    expect(money(0.4512, '$')).toBe('$0.4512');
  });
});

describe('zone overlay', () => {
  it('strokes only the edge facing price, colours by role, and never shades by score', () => {
    const { bands } = buildZoneOverlay({
      zones: [
        zone({ id: 'r', role: 'supply', score: 95 }),
        zone({ id: 'a', role: 'active', low: 133.37, high: 136.2, score: 64 }),
        zone({ id: 's', role: 'demand', low: 132.4, high: 134.3, score: 20 }),
      ],
      highlightedId: null, precision: 2, colors, showWeakness: true,
    });
    expect(bands.map((band) => band.edges)).toEqual(['bottom', 'top-bottom', 'top']);
    expect(bands[0].fill).toBe(`rgba(220, 38, 38, ${ZONE_OPACITY})`);
    expect(bands[1].fill).toBe(`rgba(217, 119, 6, ${ZONE_OPACITY})`);
    expect(bands[2].fill).toBe(`rgba(22, 163, 74, ${ZONE_OPACITY})`);
    bands.forEach((band) => expect(band.label).toBe(''));
  });

  it('writes a short left-edge label with no score, clear of the newest candles', () => {
    expect(zoneChartLabel(zone({}), { precision: 2 })).toBe('ต้าน 1 · 144.85–150.59');
    expect(zoneChartLabel(zone({ role: 'demand', rank: 2, isFlipped: true, low: 136.78, high: 139.11 }), { precision: 2 }))
      .toBe('รับ 2 · 136.78–139.11');
    const { labels } = buildZoneOverlay({ zones: [zone({})], highlightedId: null, precision: 2, colors, showWeakness: true });
    expect(labels[0]).toMatchObject({ side: 'left', drawLine: false, price: 147.72 });
    expect(labels[0].label).not.toContain('82');
  });

  it('draws the trade plan as dashed left-labelled lines, and nothing without a ready plan', () => {
    const plan = buildZoneTradePlan([
      zone({ id: 'r1', low: 144.85, high: 150.59 }),
      zone({ id: 's1', role: 'demand', origin: 'demand', low: 132.4, high: 134.3 }),
    ], 138, 2);
    const lines = buildPlanOverlay(plan, { precision: 2, colors });
    expect(lines.map((line) => line.id)).toEqual(['plan-entry', 'plan-stop', 'plan-target-1']);
    expect(lines.every((line) => line.dashed && line.side === 'left')).toBe(true);
    expect(lines[0].label).toBe('จุดเข้า 134.30');
    expect(lines[1]).toMatchObject({ label: 'ตัดขาดทุน 132.20', color: colors.negative });
    expect(lines[2].label).toBe('เป้า 1 · 144.85');
    expect(buildPlanOverlay(null, { precision: 2, colors })).toEqual([]);
    expect(buildPlanOverlay({ status: 'no-target', reason: 'x' }, { precision: 2, colors })).toEqual([]);
  });

  it('draws a zone that failed most of its tests paler, unless results are withheld', () => {
    const zones = [
      zone({ id: 'weak', touches: 3, heldCount: 1, brokenCount: 2 }),
      zone({ id: 'half', touches: 2, heldCount: 1, brokenCount: 1 }),
      zone({ id: 'untested', touches: 0, heldCount: 0, brokenCount: 0 }),
      zone({ id: 'first-test', touches: 1, heldCount: 0, brokenCount: 0, pendingCount: 1 }),
    ];
    const fills = (showWeakness: boolean) => buildZoneOverlay({ zones, highlightedId: null, precision: 2, colors, showWeakness })
      .bands.map((band) => Number(band.fill.match(/, ([\d.]+)\)$/)![1]));
    expect(fills(true)).toEqual([WEAK_ZONE_OPACITY, ZONE_OPACITY, ZONE_OPACITY, ZONE_OPACITY]);
    expect(fills(false)).toEqual([ZONE_OPACITY, ZONE_OPACITY, ZONE_OPACITY, ZONE_OPACITY]);
    // The label keeps its full colour: paler never means harder to read.
    const { labels } = buildZoneOverlay({ zones, highlightedId: null, precision: 2, colors, showWeakness: true });
    expect(new Set(labels.map((label) => label.color)).size).toBe(1);
  });

  it('emphasises the highlighted zone and dims the rest', () => {
    const { bands } = buildZoneOverlay({
      zones: [zone({ id: 'r1' }), zone({ id: 'r2', rank: 2, low: 160, high: 162, mid: 161 })],
      highlightedId: 'r2', precision: 2, colors, showWeakness: true,
    });
    expect(bands[1].edges).toBe('all');
    const alpha = (fill: string) => Number(fill.match(/, ([\d.]+)\)$/)![1]);
    expect(alpha(bands[1].fill)).toBeGreaterThan(ZONE_OPACITY);
    expect(alpha(bands[0].fill)).toBeLessThan(ZONE_OPACITY);
  });
});
