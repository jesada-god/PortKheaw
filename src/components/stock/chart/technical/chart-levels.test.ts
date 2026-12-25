import { describe, expect, it } from 'vitest';
import type { OptionsSrResult } from '@/src/lib/analytics/options-sr';
import { buildZoneTradePlan, type SRZone } from '@/src/lib/analytics/supply-demand';
import {
  EMPTY_OVERLAY, buildDrawnLevels, buildOptionLevels, buildPlanLevels, buildZoneLevels, costLine, currentPriceLine, fitPriceRange, spreadTags, spreadTagsAround, tagColor, zoneNearEdge,
} from './chart-levels';
import { distanceText, money, scalePlan, scaleRow } from './price-scale';

const text = { precision: 2 };
const colors = { text: '#c8c1c6', accent: '#e5bddf', accentText: '#1c1219' };

function zone(overrides: Partial<SRZone>): SRZone {
  return {
    id: 'z', role: 'supply', origin: 'supply', rank: 1, low: 166.77, high: 172, mid: 169.4, distancePct: 18,
    score: 82, strengthLabel: 'แข็งแรงมาก', touches: 4, heldCount: 1, brokenCount: 3, pendingCount: 0, holdRatePct: 25,
    lastTestedDate: null, createdDate: '2026-12-01T00:00:00.000Z', confluences: [], isFresh: false, isFlipped: false,
    mergedCount: 1, scoreBreakdown: [],
    ...overrides,
  };
}
const ZONES = [
  zone({ id: 'r2', rank: 2, low: 180, high: 185 }),
  zone({ id: 'r1' }),
  zone({ id: 's1', role: 'demand', origin: 'demand', low: 120, high: 126.97 }),
];
const zones = (selectedId: string | null, list = ZONES, price = 140.81) => buildZoneLevels({ zones: list, selectedId, price, text, colors });

describe('zone levels', () => {
  it('fills only the nearest zone on each side; the rest are one dashed line at the edge facing price', () => {
    const { bands, lines } = zones(null);
    expect(bands).toEqual([
      { id: 'zone-r1', low: 166.77, high: 172, fill: 'rgba(238, 90, 79, 0.2)', border: 'rgba(238, 90, 79, 0.7)' },
      { id: 'zone-s1', low: 120, high: 126.97, fill: 'rgba(33, 184, 131, 0.2)', border: 'rgba(33, 184, 131, 0.7)' },
    ]);
    expect(lines.map((line) => [line.price, line.width, line.dashed])).toEqual([[180, 1, true], [166.77, 0, true], [126.97, 0, true]]);
    expect(lines.map((line) => line.tag.text)).toEqual(['ต้าน 2  180.00', 'ต้าน 1  166.77', 'รับ 1  126.97']);
  });

  it('makes the picked zone the strongest band and keeps it in view', () => {
    const { bands, lines } = zones('r2');
    expect(bands.find((band) => band.id === 'zone-r2')?.fill).toBe('rgba(238, 90, 79, 0.34)');
    expect(lines.filter((line) => line.pinned).map((line) => line.id)).toEqual(['zone-r2']);
  });

  it('tags a zone the price is inside at its closer edge, on the side it was born on', () => {
    const inside = zone({ id: 'a', role: 'active', origin: 'demand', low: 138, high: 145 });
    expect(zoneNearEdge(inside, 140)).toBe(138);
    expect(zoneNearEdge(inside, 144)).toBe(145);
    expect(zones(null, [inside]).lines[0].tag.text).toBe('ในรับ  138.00');
  });
});

describe('plan, cost and price', () => {
  it('draws entry, stop and at most two targets, and nothing without a ready plan', () => {
    const plan = buildZoneTradePlan([...ZONES, zone({ id: 'r3', rank: 3, low: 200, high: 205 })], 140.81, 2);
    const lines = buildPlanLevels(plan, text, colors);
    expect(lines.map((line) => line.id)).toEqual(['plan-target-1', 'plan-target-2', 'plan-entry', 'plan-stop']);
    expect(lines.map((line) => line.tag.text)).toEqual(['เป้า 1  166.77', 'เป้า 2  180.00', 'เข้า  126.97', 'stop  119.80']);
    expect(buildPlanLevels(null, text, colors)).toEqual([]);
    expect(buildPlanLevels({ status: 'no-target', reason: 'x' }, text, colors)).toEqual([]);
  });

  it('converts what a tag says, never where its line is', () => {
    const baht = { precision: 2, scale: 32 };
    expect(costLine(180, baht, colors)).toMatchObject({ price: 180, tag: { text: 'ทุน  5,760.00' } });
    expect(currentPriceLine(140.81, baht, colors)[0]).toMatchObject({ price: 140.81, pinned: true, tag: { text: 'ราคา  4,505.92' } });
    expect(currentPriceLine(null, baht, colors)).toEqual([]);
    // The gutter has no room for the satang of a five-figure price.
    expect(costLine(70_405.4, text, colors).tag.text).toBe('ทุน  70,405');
  });
});

describe('option levels', () => {
  const at = (callWall: number, maxPain: number, putWall: number) => ({
    status: 'available', callWall: { price: callWall }, maxPain: { price: maxPain }, putWall: { price: putWall },
  }) as unknown as OptionsSrResult;

  it('leaves out a level more than 20% from the price', () => {
    expect(buildOptionLevels(at(120, 100, 80), 100, text, colors).map((line) => line.tag.text)).toEqual(['Call Wall  120', 'Max Pain  100', 'Put Wall  80']);
    expect(buildOptionLevels(at(120.5, 102.5, 79), 100, text, colors).map((line) => line.tag.text)).toEqual(['Max Pain  102.50']);
    expect(buildOptionLevels(null, 100, text, colors)).toEqual([]);
  });

  it('draws what the reader sent from the options page at its own price', () => {
    const drawn = (id: string, price: number, optionType: 'call' | 'put') => ({ id, price, optionType, label: '', expiration: null, visible: true });
    const lines = buildDrawnLevels([drawn('option:X', 105, 'call'), drawn('expected-move:2027-01-15:lower', 91.2, 'put'), drawn('expected-move:2027-01-15:upper', 108.8, 'call')], text, colors);
    expect(lines.map((line) => [line.tag.text, line.price, line.dashed])).toEqual([['Call  105.00', 105, true], ['กรอบล่าง  91.20', 91.2, true], ['กรอบบน  108.80', 108.8, true]]);
  });
});

describe('price axis', () => {
  const line = (price: number, pinned = false) => ({ ...costLine(price, text, colors), pinned });
  it('takes in the levels drawn, but never squeezes the bars under 40% of the axis', () => {
    expect(fitPriceRange({ minValue: 100, maxValue: 140 }, EMPTY_OVERLAY)).toEqual({ minValue: 100, maxValue: 140 });
    expect(fitPriceRange({ minValue: 100, maxValue: 140 }, { bands: [], lines: [line(150), line(90), line(400)] })).toEqual({ minValue: 90, maxValue: 150 });
  });
  it('always shows a pinned level', () => {
    expect(fitPriceRange({ minValue: 100, maxValue: 140 }, { bands: [], lines: [line(400, true)] }).maxValue).toBe(400);
  });
});

describe('tag positions', () => {
  it('keeps the spacing, the order and the edges', () => {
    const placed = spreadTags([100, 104, 300, 2, 398], 400, 28);
    const sorted = [...placed].sort((left, right) => left - right);
    sorted.slice(1).forEach((y, index) => expect(y - sorted[index]).toBeGreaterThanOrEqual(28 - 1e-9));
    expect(placed[0]).toBeLessThan(placed[1]);
    expect(placed[2]).toBe(300);
    expect(sorted[0]).toBeGreaterThanOrEqual(14);
    expect(sorted.at(-1)).toBeLessThanOrEqual(386);
  });
  it('shares the shift between two tags at one price', () => {
    expect(spreadTags([100, 100], 400, 28)).toEqual([86, 114]);
  });
  it('keeps every tag clear of the price under the pointer, wherever it is', () => {
    const tags = [20, 100, 104, 300, 390];
    for (let pointer = 13; pointer <= 387; pointer += 1) {
      const all = [...spreadTagsAround(tags, 400, 28, pointer), pointer].sort((left, right) => left - right);
      all.slice(1).forEach((y, index) => expect(y - all[index]).toBeGreaterThanOrEqual(28 - 1e-9));
      expect(all[0]).toBeGreaterThanOrEqual(13);
      expect(all.at(-1)).toBeLessThanOrEqual(387);
    }
    // A tag that is not in the way stays where it was.
    expect(spreadTagsAround([100, 300], 400, 28, 200)).toEqual([100, 300]);
  });
});

it('darkens a tag on a light surface, however the browser spells the theme colour', () => {
  expect(tagColor([238, 90, 79], '#4a444a')).toBe('rgb(156, 79, 77)');
  expect(tagColor([238, 90, 79], 'rgb(74, 68, 74)')).toBe('rgb(156, 79, 77)');
  expect(tagColor([238, 90, 79], '#c8c1c6')).toBe('rgb(229, 116, 109)');
});

describe('prices written in baht', () => {
  it('converts a plan\'s prices and leaves its percentages and reward-to-risk alone', () => {
    const plan = buildZoneTradePlan(ZONES, 140.81, 2);
    if (plan.status !== 'ready') throw new Error(plan.reason);
    const baht = scalePlan(plan, 32);
    if (baht.status !== 'ready') throw new Error(baht.reason);
    expect(baht.entry).toBe(plan.entry * 32);
    expect(baht.stop).toBe(plan.stop * 32);
    expect(baht.targets[0]).toEqual({ ...plan.targets[0], price: plan.targets[0]!.price * 32 });
    expect(baht).toMatchObject({ rr: plan.rr, riskPct: plan.riskPct, minRr: plan.minRr });
    expect(scalePlan(plan, 1)).toBe(plan);
    expect(scaleRow({ low: 1, high: 2, distancePct: 5 }, 10)).toEqual({ low: 10, high: 20, distancePct: 5 });
  });

  it('writes money with commas, four decimals under one, and a distance in whole percent', () => {
    expect(money(4635.2, '฿')).toBe('฿4,635.20');
    expect(money(0.4512, '$')).toBe('$0.4512');
    expect(distanceText(-9.8)).toBe('10%');
    expect(distanceText(0.8)).toBe('0.8%');
  });
});
