import { describe, expect, it } from 'vitest';
import type { SRZone } from './types';
import { buildZoneTradePlan, sizeZonePosition } from './trade-plan';

function zone(overrides: Partial<SRZone>): SRZone {
  return {
    id: 'z', role: 'supply', origin: 'supply', rank: 1, low: 0, high: 0, mid: 0, distancePct: 0,
    score: 50, strengthLabel: 'ปานกลาง', touches: 0, heldCount: 0, brokenCount: 0, pendingCount: 0, holdRatePct: null,
    lastTestedDate: null, createdDate: '2026-12-01T00:00:00.000Z', confluences: [], isFresh: true, isFlipped: false,
    mergedCount: 1, scoreBreakdown: [],
    ...overrides,
  };
}

const ATR = 2;
const ZONES: SRZone[] = [
  zone({ id: 'r2', rank: 2, low: 150, high: 152 }),
  zone({ id: 'r1', rank: 1, low: 140, high: 142 }),
  zone({ id: 's1', role: 'demand', origin: 'demand', rank: 1, low: 128, high: 130 }),
  zone({ id: 's2', role: 'demand', origin: 'demand', rank: 2, low: 120, high: 122 }),
];

describe('buildZoneTradePlan', () => {
  it('buys at the top of the nearest demand, stops below it and targets the front of each supply', () => {
    const plan = buildZoneTradePlan(ZONES, 135, ATR);
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready') return;
    expect(plan.entryMode).toBe('limit');
    expect(plan.entryZoneId).toBe('s1');
    expect(plan.entry).toBe(130);
    expect(plan.stop).toBeCloseTo(128 - 0.1 * ATR, 10);
    expect(plan.targets.map((target) => target.zoneId)).toEqual(['r1', 'r2']);
    expect(plan.targets[0].price).toBe(140);
    expect(plan.rr).toBeCloseTo(10 / 2.2, 10);
    expect(plan.meetsMinRr).toBe(true);
    expect(plan.riskPct).toBeCloseTo((2.2 / 130) * 100, 10);
    // Holder: first supply above the price, the demand that must hold below it.
    expect(plan.holder.takeProfit).toBe(140);
    expect(plan.holder.cutBelow).toBeCloseTo(127.8, 10);
  });

  it('enters at the current price when it is already inside a demand-origin zone', () => {
    const zones = [ZONES[1], zone({ id: 'a', role: 'active', origin: 'demand', rank: 1, low: 133, high: 136 })];
    const plan = buildZoneTradePlan(zones, 135, ATR);
    if (plan.status !== 'ready') throw new Error(plan.status);
    expect(plan.entryMode).toBe('in-zone');
    expect(plan.entry).toBe(135);
    expect(plan.stop).toBeCloseTo(132.8, 10);
  });

  it('never treats a supply-origin zone price is inside as the entry', () => {
    const zones = [zone({ id: 'a', role: 'active', origin: 'supply', low: 134, high: 137 }), ZONES[2]];
    const plan = buildZoneTradePlan(zones, 135, ATR);
    if (plan.status !== 'ready') throw new Error(plan.status);
    expect(plan.entryZoneId).toBe('s1');
    // ...but it is the first place sellers are expected above that entry.
    expect(plan.targets[0]).toMatchObject({ zoneId: 'a', price: 134 });
  });

  it('flags a reward too small for its risk', () => {
    const plan = buildZoneTradePlan([zone({ id: 'r1', low: 132, high: 134 }), ZONES[2]], 131, ATR);
    if (plan.status !== 'ready') throw new Error(plan.status);
    expect(plan.rr).toBeLessThan(2);
    expect(plan.meetsMinRr).toBe(false);
  });

  it('refuses to invent a level when a side is missing', () => {
    expect(buildZoneTradePlan(ZONES.slice(0, 2), 135, ATR).status).toBe('no-demand');
    expect(buildZoneTradePlan(ZONES.slice(2), 135, ATR).status).toBe('no-target');
    expect(buildZoneTradePlan(ZONES, 135, 0).status).toBe('no-demand');
  });
});

describe('sizeZonePosition', () => {
  it('computes every figure from the whole shares it shows', () => {
    const size = sizeZonePosition(1_000, 1, 126.97, 117.35, 166.77)!;
    expect(size.shares).toBe(1);
    expect(size.notional).toBeCloseTo(126.97, 10);
    expect(size.maxLoss).toBeCloseTo(9.62, 10);
    expect(size.gainAtTarget).toBeCloseTo(39.8, 10);
    expect(size.limitedBy).toBe('risk');
  });

  it('rounds down, so the loss stays inside the risk budget', () => {
    const size = sizeZonePosition(1_000, 1, 130, 127.8, 140)!;
    expect(size.shares).toBe(4);
    expect(size.maxLoss).toBeCloseTo(8.8, 10);
    expect(size.maxLoss).toBeLessThanOrEqual(size.riskBudget);
    expect(size.gainAtTarget).toBeCloseTo(40, 10);
  });

  it('does not lose a share to floating point', () => {
    // 30 / 0.1 is 299.99999999999994 when the stop distance is 100.1 - 100.
    expect(sizeZonePosition(100_000, 0.03, 100.1, 100, 101)!.shares).toBe(300);
  });

  it('says what blocked the trade when not even one share fits', () => {
    expect(sizeZonePosition(1_000, 0.5, 126.97, 117.35, 166.77)).toMatchObject({ shares: 0, notional: 0, maxLoss: 0, limitedBy: 'risk', riskBudget: 5 });
    expect(sizeZonePosition(100, 50, 126.97, 117.35, 166.77)).toMatchObject({ shares: 0, limitedBy: 'capital' });
  });

  it('never sizes past the capital when the stop is very tight', () => {
    const size = sizeZonePosition(1_000, 2, 100, 99.9, 101)!;
    expect(size.shares).toBe(10);
    expect(size.notional).toBeLessThanOrEqual(1_000);
    expect(size.limitedBy).toBe('capital');
    expect(size.maxLoss).toBeCloseTo(1, 10);
  });

  it('returns null for an unusable input', () => {
    expect(sizeZonePosition(0, 1, 130, 128, 140)).toBeNull();
    expect(sizeZonePosition(1_000, 1, 128, 130, 140)).toBeNull();
  });
});
