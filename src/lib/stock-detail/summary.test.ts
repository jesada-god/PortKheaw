import { describe, expect, it } from 'vitest';
import type { EarningsSchedule } from '@/src/lib/analytics/earnings/types';
import type {
  MarketSignalResult,
  MarketSignalScoreComponent,
  MarketSignalState,
} from '@/src/lib/analytics/market-signal/types';
import { classifySupplyDemandZones, type DetectedZone, type SupplyDemandDetection } from '@/src/lib/analytics/supply-demand';
import { buildStockSummary } from './summary';

function component(normalizedScore: number | null): MarketSignalScoreComponent {
  return {
    points: normalizedScore === null ? null : Math.round(normalizedScore * 30),
    maxPoints: 30,
    normalizedScore,
    coverage: 1,
    factorsUsed: 3,
    available: normalizedScore !== null,
  };
}

function signal(
  {
    emaTrend = 0.8,
    momentum = 0.8,
    state = 'BULLISH' as MarketSignalState,
  }: { emaTrend?: number | null; momentum?: number | null; state?: MarketSignalState } = {},
): MarketSignalResult {
  return {
    symbol: 'AAPL',
    timeframe: '1D',
    calculatedAt: '2026-08-16T00:00:00.000Z',
    latestCandleAt: null,
    source: 'test',
    freshness: { status: 'delayed', asOf: null, maxAgeSeconds: null },
    dataPoints: { received: 300, finalized: 299 },
    scoreBreakdown: {
      emaTrend: component(emaTrend),
      momentum: component(momentum),
      trendStrength: component(0),
      volume: component(0),
      priceStructure: component(0),
    },
    reasons: [],
    warnings: [],
    flags: [],
    metrics: {} as MarketSignalResult['metrics'],
    confidenceBreakdown: {} as MarketSignalResult['confidenceBreakdown'],
    status: 'available',
    state,
    bias: 'bullish',
    score: 60,
    confidence: 70,
    confidenceLabel: 'Medium',
    evidenceAgreement: 70,
    evidenceAgreementLabel: 'Medium',
  };
}

const zone = (id: string, origin: 'supply' | 'demand', low: number, high: number): DetectedZone => ({
  id, origin, low, high, createdIndex: 0, createdTime: 1_700_000_000, touches: 0, heldCount: 0, brokenCount: 0,
  pendingCount: 0, lastTestedTime: null, hasOrderBlock: false, strongDeparture: false, mergedCount: 1,
});

/** One zone a side, each reaching away from the price, so the edge quoted is the argument. */
function zones(support: number | null, resistance: number | null): SupplyDemandDetection {
  return {
    status: 'available', atr: 1, dataPoints: 250,
    zones: [
      ...(support === null ? [] : [zone('s', 'demand', support * 0.99, support)]),
      ...(resistance === null ? [] : [zone('r', 'supply', resistance, resistance * 1.01)]),
    ],
  };
}

const earnings: EarningsSchedule = {
  status: 'available',
  symbol: 'AAPL',
  reportDate: '2026-08-28',
  timeOfDay: 'post-market',
  epsEstimate: null,
  daysToEarnings: 12,
  provider: 'alpha-vantage',
  asOf: '2026-08-16T00:00:00.000Z',
  stale: false,
};

const formatPrice = (value: number) => `${value.toFixed(2)} USD`;
const base = { price: 195, formatPrice, earnings: null as EarningsSchedule | null };

describe('the level rows', () => {
  it('restates the canonical levels and report date, each pointing at an existing tab', () => {
    const { levels } = buildStockSummary({
      ...base,
      marketSignal: signal(), zones: zones(185, 205),
      earnings,
    });

    expect(levels.map((item) => item.id)).toEqual(['support', 'resistance', 'earnings']);
    expect(levels[0]!.text).toContain('แนวรับใกล้ที่สุด (รายวัน) 185.00 USD');
    expect(levels[0]!.target).toBe('Chart');
    expect(levels[1]!.text).toContain('แนวต้านใกล้ที่สุด (รายวัน) 205.00 USD');
    expect(levels[2]!.text).toContain('อีก 12 วัน');
    expect(levels[2]!.target).toBe('Financials');
  });

  it('states the distance from the price the header is already showing', () => {
    const { levels } = buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(180, null) });
    expect(levels[0]!.text).toContain('ห่างจากราคาปัจจุบัน 10.0%');
  });

  it('follows a level that price has crossed to its new side, as the chart does', () => {
    const { levels } = buildStockSummary({ ...base, marketSignal: null, zones: zones(190, null), price: 180 });
    expect(levels.map((item) => item.id)).toEqual(['resistance']);
    expect(levels[0]!.text).toContain('188.10 USD');
  });

  it('says so when price is inside a zone, and does not also call it near the next', () => {
    const inside: SupplyDemandDetection = { status: 'available', atr: 1, dataPoints: 250, zones: [zone('a', 'supply', 194, 196), zone('b', 'supply', 198, 199)] };
    const view = buildStockSummary({ ...base, marketSignal: signal(), zones: inside });
    expect(view.levels.map((item) => item.text)).toEqual([
      'ราคาอยู่ในโซนแนวต้าน (รายวัน) 194.00 USD – 196.00 USD',
      expect.stringContaining('แนวต้านใกล้ที่สุด (รายวัน) 198.00 USD'),
    ]);
    expect(view.closing).toBe('ยังเป็นขาขึ้น');
  });

  it('names the same edges as the zones the chart lists', () => {
    const detection = zones(185, 205);
    const chart = classifySupplyDemandZones(detection, 195);
    if (chart.status !== 'available') throw new Error('no zones');
    const { levels } = buildStockSummary({ ...base, marketSignal: null, zones: detection });
    expect(levels[0]!.text).toContain(formatPrice(chart.demand[0]!.high));
    expect(levels[1]!.text).toContain(formatPrice(chart.supply[0]!.low));
  });
});

describe('distance from the headline price', () => {
  it.each([
    [140.81, 135.56, 141.82, '3.7%', '0.7%'],
    [13.08, 12.5, 14, '4.4%', '7.0%'],
    [0.8, 0.76, 0.9, '5.0%', '12.5%'],
  ])('measures from %p', (price, support, resistance, below, above) => {
    const { levels } = buildStockSummary({ ...base, price, marketSignal: signal(), zones: zones(support, resistance) });
    expect(levels[0]!.text).toContain(`ห่างจากราคาปัจจุบัน ${below}`);
    expect(levels[1]!.text).toContain(`ห่างจากราคาปัจจุบัน ${above}`);
  });
});

describe('the report date', () => {
  const text = (input: Partial<Parameters<typeof buildStockSummary>[0]>) => (
    buildStockSummary({ ...base, marketSignal: null, earnings, ...input }).levels[0]?.text
  );

  it('reads as an estimate unless it was confirmed', () => {
    expect(text({})).toContain('(คาดการณ์)');
    expect(text({ earningsConfirmed: false })).toContain('(คาดการณ์)');
    expect(text({ earningsConfirmed: true })).not.toContain('คาดการณ์');
  });

  it('counts days from the date in New York, not in Bangkok or UTC', () => {
    // 27 Aug, 10:00 in Bangkok and 03:00 UTC — still 26 Aug in New York.
    expect(text({ now: '2026-08-27T03:00:00.000Z' })).toContain('อีก 2 วัน');
    // One minute either side of midnight in New York (UTC-4 in August).
    expect(text({ now: '2026-08-27T03:59:00.000Z' })).toContain('อีก 2 วัน');
    expect(text({ now: '2026-08-27T04:01:00.000Z' })).toContain('อีก 1 วัน');
    expect(text({ now: '2026-08-28T15:00:00.000Z' })).toContain('ประกาศผลประกอบการวันนี้');
    // Already reported: a page left open drops the row instead of counting down.
    expect(text({ now: '2026-08-29T15:00:00.000Z' })).toBeUndefined();
  });

  it('is not thrown off by the winter clock change', () => {
    // 04:30 UTC on 1 Dec is 23:30 on 30 Nov in New York (UTC-5).
    const winter = { ...earnings, reportDate: '2026-12-02' } as EarningsSchedule;
    expect(text({ earnings: winter, now: '2026-12-01T04:30:00.000Z' })).toContain('อีก 2 วัน');
    expect(text({ earnings: winter, now: '2026-10-31T16:00:00.000Z' })).toContain('อีก 32 วัน');
  });
});

describe('what a reading was measured on', () => {
  const basis = (metrics: Partial<Extract<MarketSignalResult, { status: 'available' }>['metrics']>) => {
    const value = signal();
    Object.assign(value.metrics, metrics);
    return buildStockSummary({ ...base, marketSignal: value }).statuses.map((row) => row.basis);
  };

  it('names the periods the engine used', () => {
    expect(basis({ ema20: 1, ema50: 1, ema200: 1, rsi14: 50, macdSignal: 0, atr14: 1 }))
      .toEqual(['EMA 20/50/200 วัน', 'RSI 14 วัน + MACD 12/26/9 วัน']);
  });

  it('leaves out an average a young listing does not have', () => {
    expect(basis({ ema20: 1, ema50: 1, ema200: null, rsi14: 50, macdSignal: null, atr14: 1 }))
      .toEqual(['EMA 20/50 วัน', 'RSI 14 วัน']);
  });

  it('claims nothing when the inputs were not published', () => {
    expect(basis({})).toEqual([null, null]);
  });
});

describe('the status rows', () => {
  /*
   * The engine clamps each component to −1…+1 and the cut points sit at ±0.4,
   * so these walk both boundaries from both sides. A rescaled score is the one
   * arithmetic step in this module, and an off-by-one in it would silently
   * re-label every stock page in the product.
   */
  it.each([
    [1, 'good', 'ขาขึ้น'],
    [0.4, 'good', 'ขาขึ้น'],
    [0.39, 'neutral', 'ทรงตัว'],
    [0, 'neutral', 'ทรงตัว'],
    [-0.39, 'weak', 'อ่อนแรง'],
    [-0.4, 'weak', 'อ่อนแรง'],
    [-0.41, 'bad', 'ขาลง'],
    [-1, 'bad', 'ขาลง'],
  ])('reads a trend component of %p as %s', (normalized, level, label) => {
    const { statuses } = buildStockSummary({ ...base, marketSignal: signal({ emaTrend: normalized }), zones: zones(null, null) });
    const trend = statuses.find((row) => row.id === 'trend')!;
    expect(trend.level).toBe(level);
    expect(trend.label).toBe(label);
  });

  it('gives แนวโน้ม and แรงส่ง their own words for the same level', () => {
    const { statuses } = buildStockSummary({
      ...base,
      marketSignal: signal({ emaTrend: 0.9, momentum: 0.9 }), zones: zones(null, null),
    });
    expect(statuses.map((row) => row.name)).toEqual(['แนวโน้ม', 'แรงส่ง']);
    expect(statuses[0]!.label).toBe('ขาขึ้น');
    // A trend "ขาขึ้น" and momentum "ขาขึ้น" would be one word doing two jobs.
    expect(statuses[1]!.label).toBe('แข็งแรง');
  });

  /*
   * A component the engine could not compute is DROPPED. Not "—", not "N/A",
   * and not ⚪: the row is a reading, and there is no reading to report.
   */
  it('drops a component the engine could not compute', () => {
    const { statuses } = buildStockSummary({
      ...base,
      marketSignal: signal({ emaTrend: null, momentum: 0.9 }), zones: zones(null, null),
    });
    expect(statuses.map((row) => row.id)).toEqual(['momentum']);
  });

  it('never prints a score, a placeholder or a locked row', () => {
    const { statuses } = buildStockSummary({ ...base, marketSignal: signal(), zones: zones(185, 205) });
    for (const row of statuses) {
      expect(row.label).not.toMatch(/\d/);
      expect(row.label).not.toMatch(/—|N\/A|ล็อก|อัปเกรด/);
    }
  });

  /*
   * มูลค่าหุ้น and ความเสี่ยง were in the brief and are deliberately absent:
   * nothing in this product adjudicates either, so a row would be an invented
   * threshold printed as a measurement. งบการเงิน is the same case wearing a
   * real service — fundamentals publishes P/E and market cap, and no verdict.
   */
  it('has no row for a judgement no service makes', () => {
    const { statuses } = buildStockSummary({ ...base, marketSignal: signal(), zones: zones(185, 205), earnings });
    expect(statuses.map((row) => row.name)).toEqual(['แนวโน้ม', 'แรงส่ง']);
    for (const row of statuses) {
      expect(row.name).not.toBe('มูลค่าหุ้น');
      expect(row.name).not.toBe('ความเสี่ยง');
      expect(row.name).not.toBe('งบการเงิน');
    }
  });

  it('shows a reader without the entitlement no rows at all', () => {
    const view = buildStockSummary({ ...base, marketSignal: null, earnings });
    expect(view.statuses).toEqual([]);
    // The earnings row does not depend on the signal, so it survives.
    expect(view.levels.map((item) => item.id)).toEqual(['earnings']);
  });
});

describe('the closing line', () => {
  it('names the direction, and the level the price is standing near', () => {
    // 205 is 2.5% above 195 — inside the 3% band.
    expect(buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(150, 205) }).closing)
      .toBe('ยังเป็นขาขึ้น แต่ราคาใกล้แนวต้าน');
    expect(buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(196, 400) }).closing)
      .toBe('ยังเป็นขาขึ้น และราคาใกล้แนวรับ');
  });

  it('says the direction alone when the price is not near either edge', () => {
    expect(buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(150, 400) }).closing)
      .toBe('ยังเป็นขาขึ้น');
  });

  it('reads the direction off the same table the card paints itself from', () => {
    const closingFor = (state: MarketSignalState, emaTrend: number | null) =>
      buildStockSummary({ ...base, price: 200, marketSignal: signal({ state, emaTrend }), zones: zones(null, null) }).closing;
    expect(closingFor('STRONG_BEARISH', -0.8)).toBe('ยังเป็นขาลง');
    expect(closingFor('SIDEWAYS', 0)).toBe('ยังไม่มีทิศทางชัดเจน');
    expect(closingFor('SIDEWAYS', null)).toBe('ยังไม่มีทิศทางชัดเจน');
    expect(closingFor('OVEREXTENDED', 0)).toBe('แนวโน้มเริ่มอ่อนแรง');
  });

  it('never contradicts the แนวโน้ม row printed under it', () => {
    const view = (state: MarketSignalState, emaTrend: number, support: number | null = null) =>
      buildStockSummary({ ...base, price: 200, marketSignal: signal({ state, emaTrend }), zones: zones(support, null) });
    expect(view('SIDEWAYS', -0.8).closing).toBe('แนวโน้มเป็นขาลง แต่สัญญาณรวมยังไม่ชัดเจน');
    expect(view('SIDEWAYS', -0.8, 199).closing).toBe('แนวโน้มเป็นขาลง แต่สัญญาณรวมยังไม่ชัดเจน · ราคาใกล้แนวรับ');
    expect(view('BULLISH', -0.8).closing).toBe('สัญญาณรวมเป็นบวก แต่แนวโน้มเป็นขาลง');
    // Where the row names a direction, the sentence names the same one.
    for (const state of ['STRONG_BULLISH', 'BULLISH', 'SIDEWAYS', 'OVEREXTENDED', 'BEARISH', 'STRONG_BEARISH'] as MarketSignalState[]) {
      for (const [emaTrend, word] of [[0.8, 'ขาขึ้น'], [-0.8, 'ขาลง']] as const) {
        expect(view(state, emaTrend).statuses[0]!.label).toBe(word);
        expect(view(state, emaTrend).closing).toContain(word);
      }
    }
  });

  /*
   * Only ONE clause is ever added. Price near both edges happens on a narrow
   * range, and "ใกล้แนวต้าน และใกล้แนวรับ" is a sentence that cancels itself out.
   */
  it('never names both edges at once', () => {
    const closing = buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(199, 201) }).closing!;
    expect(closing).toContain('แนวต้าน');
    expect(closing).not.toContain('แนวรับ');
  });

  it('is a sentence, never a paragraph, and never mentions how it was produced', () => {
    const closing = buildStockSummary({ ...base, price: 200, marketSignal: signal(), zones: zones(150, 205) }).closing!;
    expect(closing.length).toBeLessThan(60);
    for (const banned of ['AI', 'ระบบประเมิน', 'จากการวิเคราะห์', 'มีความเป็นไปได้', '%']) {
      expect(closing).not.toContain(banned);
    }
  });

  it('has no line at all when there is no reading to open with', () => {
    expect(buildStockSummary({ ...base, marketSignal: null, earnings }).closing).toBeNull();
  });
});

describe('the whole view', () => {
  it('produces nothing at all when no canonical source answered', () => {
    expect(buildStockSummary({ ...base, marketSignal: null }))
      .toEqual({ statuses: [], levels: [], closing: null });
    expect(buildStockSummary({
      ...base,
      marketSignal: null,
      earnings: {
        status: 'unavailable',
        symbol: 'AAPL',
        reason: 'not-configured',
        message: 'ยังไม่ได้ตั้งค่าผู้ให้บริการปฏิทินงบการเงินบนเซิร์ฟเวอร์',
        provider: null,
        asOf: null,
      },
    })).toEqual({ statuses: [], levels: [], closing: null });
  });

  it('lets no null, undefined or NaN reach any string it builds', () => {
    const view = buildStockSummary({
      ...base,
      price: null,
      formatPrice,
      marketSignal: signal(), zones: zones(185, 205),
      earnings,
    });
    const text = [
      ...view.statuses.map((row) => `${row.name}${row.label}`),
      ...view.levels.map((item) => item.text),
      view.closing ?? '',
    ].join(' ');
    expect(text).not.toMatch(/undefined|null|NaN|Infinity/);
  });
});
