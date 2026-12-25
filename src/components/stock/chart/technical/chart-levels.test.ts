import { describe, expect, it } from 'vitest';
import type { OptionsSrResult } from '@/src/lib/analytics/options-sr';
import { buildZoneTradePlan, type SRZone } from '@/src/lib/analytics/supply-demand';
import {
  EMPTY_OVERLAY, buildDrawnLevels, buildOptionLevels, buildPlanLevels, buildZoneLevels, costLine, currentPriceLine, fitPriceRange, mergeTags, placeTags, tagColor, zoneNearEdge,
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

  it('names both edges of a zone the price is inside, on the side it was born on', () => {
    const inside = zone({ id: 'a', role: 'active', origin: 'demand', low: 138, high: 145 });
    expect(zoneNearEdge(inside, 140)).toBe(138);
    expect(zoneNearEdge(inside, 144)).toBe(145);
    expect(zones(null, [inside]).lines[0]).toMatchObject({ price: 138, range: { low: 138, high: 145 }, tag: { text: 'ในโซนรับ  138.00–145.00' } });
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

describe('tags at one price', () => {
  const walls = { status: 'available', callWall: { price: 7.5 }, maxPain: { price: 7.5 }, putWall: { price: 7 } } as unknown as OptionsSrResult;

  it('share one tag, and every line is still drawn', () => {
    const lines = buildOptionLevels(walls, 7.09, text, colors);
    expect(lines).toHaveLength(3);
    expect(mergeTags(lines).map((line) => line.tag.text)).toEqual(['Call Wall / Max Pain  7.50', 'Put Wall  7']);
  });

  it('are joined by the price they show, so 7 and 7.00 are one', () => {
    const merged = mergeTags([...buildOptionLevels(walls, 7.09, text, colors), costLine(7.001, text, colors)]);
    expect(merged.map((line) => line.tag.text)).toEqual(['Call Wall / Max Pain  7.50', 'Put Wall / ทุน  7.00']);
  });

  it('take the place and the colour of the price now, wherever it is in the list', () => {
    const now = currentPriceLine(7.09, text, colors);
    for (const lines of [[costLine(7.0903, text, colors), ...now], [...now, costLine(7.0903, text, colors)]]) {
      expect(mergeTags(lines)).toMatchObject([{ id: 'current', price: 7.09, anchored: true, tag: { text: 'ราคา / ทุน  7.09', background: colors.accent } }]);
    }
  });

  it('never join a zone the price is inside, whose tag is a range', () => {
    const inside = zones(null, [zone({ role: 'active', origin: 'demand', low: 138, high: 145 })]).lines;
    expect(mergeTags([...inside, costLine(145, text, colors)])).toHaveLength(2);
  });
});

describe('tag positions', () => {
  const GAP = 2;
  const slots = (ys: number[], size = 26) => ys.map((y) => ({ y, size }));
  const clear = (placed: (number | null)[], sizes: number[], height: number) => {
    const boxes = placed.flatMap((y, index) => (y == null ? [] : [{ top: y - sizes[index] / 2, bottom: y + sizes[index] / 2 }])).sort((left, right) => left.top - right.top);
    boxes.slice(1).forEach((box, index) => expect(box.top - boxes[index].bottom).toBeGreaterThanOrEqual(GAP - 1e-9));
    expect(boxes[0].top).toBeGreaterThanOrEqual(-1e-9);
    expect(boxes.at(-1)!.bottom).toBeLessThanOrEqual(height + 1e-9);
  };

  it('leaves a tag with room exactly on its line', () => {
    expect(placeTags(slots([60, 200, 340]), 400, GAP)).toEqual([60, 200, 340]);
  });

  it('moves two that collide by half each, and no other', () => {
    expect(placeTags(slots([100, 100, 300]), 400, GAP)).toEqual([86, 114, 300]);
  });

  it('keeps tags of different heights clear of each other, in order and inside the edges', () => {
    const sizes = [26, 40, 26, 54, 26];
    const placed = placeTags([100, 104, 300, 2, 398].map((y, index) => ({ y, size: sizes[index] })), 400, GAP);
    clear(placed, sizes, 400);
    expect(placed[3]!).toBeLessThan(placed[0]!);
    expect(placed[0]!).toBeLessThan(placed[1]!);
    expect(placed[2]).toBe(300);
  });

  it('never moves the price now: the others go over or under it, wherever it is', () => {
    const others = [20, 100, 104, 300, 390];
    for (let price = 13; price <= 387; price += 1) {
      const placed = placeTags([...slots(others), { y: price, size: 26, fixed: true }], 400, GAP);
      expect(placed.at(-1)).toBe(price);
      expect(placed).not.toContain(null);
      clear(placed, new Array(6).fill(26), 400);
    }
    expect(placeTags([...slots([100, 300]), { y: 200, size: 26, fixed: true }], 400, GAP)).toEqual([100, 300, 200]);
  });

  it('takes the shorter way round the price now', () => {
    const placed = placeTags([{ y: 205, size: 26 }, { y: 200, size: 26, fixed: true }, { y: 196, size: 26 }], 400, GAP);
    expect(placed).toEqual([228, 200, 172]);
  });

  it('keeps a stop just under the price below it, though over it is nearer, while there is room', () => {
    const levels = [{ y: 40, size: 26 }, { y: 103, size: 26 }, { y: 100, size: 40, fixed: true }];
    expect(placeTags(levels, 400, GAP)).toEqual([40, 135, 100]);
    expect(placeTags([{ y: 101, size: 26 }, { y: 100, size: 40, fixed: true }], 148, GAP)).toEqual([135, 100]);
    // No room under it: better over the price, with its leader, than not at all.
    expect(placeTags([{ y: 103, size: 26 }, { y: 100, size: 40, fixed: true }], 130, GAP)).toEqual([65, 100]);
  });

  it('drops the level furthest from the price when there is no room for all', () => {
    const placed = placeTags([{ y: 10, size: 26 }, { y: 48, size: 26 }, { y: 60, size: 26, fixed: true }, { y: 75, size: 26 }], 102, GAP);
    expect(placed[2]).toBe(60);
    expect(placed.map((y) => y == null)).toEqual([true, false, false, false]);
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
