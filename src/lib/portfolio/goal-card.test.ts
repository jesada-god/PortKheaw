import { describe, expect, it } from 'vitest';
import { aggregatePortfolioSummaries } from './aggregate';
import { calculatePortfolio } from './calculations';
import {
  buildPortfolioGoalCardModel,
  portfolioTodayMood,
  portfolioTodayState,
  portfolioSummaryMascotState,
  resolvePortfolioMascotState,
} from './goal-card';
import type { MarketPriceInput, PortfolioSummary, PortfolioTransaction } from './types';

function transaction(overrides: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    portfolioId: overrides.portfolioId ?? 'portfolio-1',
    type: overrides.type ?? 'deposit',
    symbol: overrides.symbol ?? null,
    quantity: overrides.quantity ?? null,
    price: overrides.price ?? null,
    amount: overrides.amount ?? null,
    normalizedAmountUsd: overrides.normalizedAmountUsd ?? overrides.amount ?? null,
    normalizedPriceUsd: overrides.normalizedPriceUsd ?? overrides.price ?? null,
    occurredAt: overrides.occurredAt ?? '2026-07-31',
    occurredAtTime: overrides.occurredAtTime ?? '2026-07-31T14:30:00.000Z',
    note: overrides.note ?? null,
    createdAt: overrides.createdAt ?? '2026-07-31T14:30:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-07-31T14:30:00.000Z',
  };
}

function stockSummary(quote: MarketPriceInput): PortfolioSummary {
  return calculatePortfolio([
    transaction({ id: 'deposit', type: 'deposit', amount: '1000' }),
    transaction({
      id: 'buy',
      type: 'acquisition',
      symbol: 'KHEAW',
      quantity: '1',
      price: '100',
      normalizedPriceUsd: '100',
      occurredAtTime: '2026-07-31T14:31:00.000Z',
      createdAt: '2026-07-31T14:31:00.000Z',
    }),
  ], { KHEAW: quote });
}

function readySummary(percent: number, amount = 10): PortfolioSummary {
  return {
    ...stockSummary({
      price: 110,
      previousClose: 100,
      asOf: '2026-08-01T03:15:00.000Z',
    }),
    todayChange: amount,
    todayChangePercent: percent,
  };
}

describe('portfolio goal card model', () => {
  it('keeps the true progress above 100% while clamping only the bar, and rejects target 0', () => {
    const reached = buildPortfolioGoalCardModel({
      scope: 'selected',
      summary: { ...readySummary(1), totalValue: 125 },
      goal: { targetValueUsd: 100, targetDate: null },
      activePortfolios: 1,
      totalPortfolios: 1,
    });
    expect(reached.progress.progressPercent).toBe(125);
    expect(reached.progressBarPercent).toBe(100);

    const invalid = buildPortfolioGoalCardModel({
      scope: 'selected',
      summary: readySummary(1),
      goal: { targetValueUsd: 0, targetDate: null },
      activePortfolios: 1,
      totalPortfolios: 1,
    });
    expect(invalid.progress).toMatchObject({ progressPercent: null, status: 'unavailable' });
    expect(invalid.progressBarPercent).toBe(0);
  });

  it.each([
    [3, 'strongGain'],
    [2.999, 'gain'],
    [0.5, 'gain'],
    [0.499, 'neutral'],
    [-0.499, 'neutral'],
    [-0.5, 'smallLoss'],
    [-2.999, 'smallLoss'],
    [-3, 'loss'],
    [-6.999, 'loss'],
    [-7, 'heavyLoss'],
  ] as const)('maps Today P/L % boundary %s to %s', (value, expected) => {
    expect(portfolioTodayMood(value)).toBe(expected);
  });

  it('reads the portfolio, not the day', () => {
    const up = { ...readySummary(-8), totalGain: 40, totalGainPercent: 4 };
    expect(portfolioSummaryMascotState(up)).toMatchObject({ mood: 'strongGain', source: 'total', percent: 4 });
    const down = { ...readySummary(5), totalGain: -40, totalGainPercent: -4 };
    expect(portfolioSummaryMascotState(down)).toMatchObject({ mood: 'loss', source: 'total', percent: -4 });
  });

  it('is not cheered by a deposit nor upset by a withdrawal', () => {
    const ledger = [
      transaction({ id: '1', type: 'deposit', amount: '1000' }),
      transaction({ id: '2', type: 'acquisition', symbol: 'KHEAW', quantity: '1', price: '100', occurredAtTime: '2026-07-31T14:31:00.000Z' }),
    ];
    const later = (type: 'deposit' | 'withdrawal') => transaction({ id: '3', type, amount: '500', occurredAtTime: '2026-07-31T15:00:00.000Z' });
    const flat = { KHEAW: { price: 100, previousClose: 100 } };
    for (const type of ['deposit', 'withdrawal'] as const) {
      const moved = calculatePortfolio([...ledger, later(type)], flat);
      expect(moved.totalGain).toBe(0);
      expect(moved.totalGainPercent).toBe(0);
      expect(portfolioSummaryMascotState(moved).mood).toBe('neutral');
    }
    const up = { KHEAW: { price: 140, previousClose: 100 } };
    const before = calculatePortfolio(ledger, up);
    const after = calculatePortfolio([...ledger, later('withdrawal')], up);
    expect(after.totalGain).toBe(before.totalGain);
    expect(after.totalGainPercent).toBe(before.totalGainPercent);
    expect(portfolioSummaryMascotState(after)).toEqual(portfolioSummaryMascotState(before));
    // A deposit adds no gain either; it only spreads the same gain over more money.
    expect(calculatePortfolio([...ledger, later('deposit')], up).totalGain).toBe(before.totalGain);
  });

  it('reads the selected scope total without substituting zero for unavailable values', () => {
    expect(resolvePortfolioMascotState({
      totalReturnPct: 12.51,
    })).toEqual({
      mood: 'strongGain',
      source: 'total',
      specialEvent: null,
      percent: 12.51,
      message: 'วาสนาผู้ใดหนอออ!',
    });
    expect(resolvePortfolioMascotState({
      totalReturnPct: null,
    })).toEqual({
      mood: 'neutral',
      source: 'none',
      specialEvent: null,
      percent: null,
      message: 'รอเจ้าตื่น',
    });
  });

  it.each([
    [-50, 'lossOver50', 'heavyLoss', 'วัดไหนข้าวอร่อยบอกด้วย'],
    [50, 'gainOver50', 'strongGain', 'มื้อนี้ชาบูต้องเข้าแล้วมะ!'],
    [99.99, 'gainOver50', 'strongGain', 'มื้อนี้ชาบูต้องเข้าแล้วมะ!'],
    [100, 'gainOver100', 'strongGain', 'โอ๊ย! รวยไม่ไหวแล้ววว'],
  ] as const)('lets total return %s trigger special event %s', (totalReturnPct, specialEvent, mood, message) => {
    expect(resolvePortfolioMascotState({
      totalReturnPct,
    })).toEqual({ mood, source: 'total', specialEvent, percent: totalReturnPct, message });
  });

  it('keeps +12.51% on the normal fallback path', () => {
    expect(resolvePortfolioMascotState({
      totalReturnPct: 12.51,
    })).toMatchObject({ mood: 'strongGain', source: 'total', specialEvent: null });
  });

  it.each([
    [4, 'วาสนาผู้ใดหนอออ!'],
    [1, 'ยกโลว์โชว์เหนือ'],
    [0, 'รอเจ้าตื่น'],
    [-1, 'แค่ Pullback (มั้ง?)'],
    [-4, 'จะวูบของแทร่'],
    [-8, 'สู้ชีวิตแต่โดนกราฟสู้กลับ!'],
  ] as const)('uses source-safe total copy for normal mood %s', (totalReturnPct, message) => {
    expect(resolvePortfolioMascotState({
      totalReturnPct,
    }).message).toBe(message);
  });

  it('uses all six exact encouragement messages', () => {
    const cases = [
      [4, 'วาสนาผู้ใดหนอออ!'],
      [1, 'ยกโลว์โชว์เหนือ'],
      [0, 'รอเจ้าตื่น'],
      [-1, 'แค่ Pullback (มั้ง?)'],
      [-4, 'จะวูบของแทร่'],
      [-9, 'สู้ชีวิตแต่โดนกราฟสู้กลับ!'],
    ] as const;
    for (const [value, message] of cases) {
      expect(portfolioTodayState(readySummary(value))).toMatchObject({ kind: 'ready', message });
    }
  });

  it('never falls back to Total P/L when Today P/L is unavailable', () => {
    const state = portfolioTodayState({
      ...stockSummary({ price: 110, previousClose: null }),
      totalGain: 999,
      totalGainPercent: 123,
      todayChange: null,
      todayChangePercent: null,
    });
    expect(state).toEqual({
      kind: 'unavailable',
      mood: 'unavailable',
      title: 'วันนี้ยังไม่มีข้อมูล',
      message: 'ยังไม่มีราคาปิดวันก่อนสำหรับบางสินทรัพย์',
    });
    expect(state).not.toHaveProperty('amount');
    expect(state).not.toHaveProperty('percent');
  });

  it('distinguishes no-holdings empty state from assets with unavailable Today P/L', () => {
    const empty = calculatePortfolio([
      transaction({ id: 'cash', type: 'deposit', amount: '1000' }),
    ]);
    expect(portfolioTodayState(empty)).toEqual({
      kind: 'empty',
      mood: 'unavailable',
      title: 'ยังไม่มีสถานะพอร์ต',
      message: 'ลองเพิ่มสถานะพอร์ตและหุ้นหรือออปชันที่ถืออยู่สิ',
    });

    expect(portfolioTodayState(stockSummary({ price: 110, previousClose: null }))).toMatchObject({
      kind: 'unavailable',
      title: 'วันนี้ยังไม่มีข้อมูล',
    });
  });

  it('preserves selected and aggregate scopes without mixing their values or goals', () => {
    const selected = { ...readySummary(1), totalValue: 400 };
    const other = { ...readySummary(-1), totalValue: 600 };
    const aggregate = aggregatePortfolioSummaries([selected, other]);
    const selectedModel = buildPortfolioGoalCardModel({
      scope: 'selected',
      summary: selected,
      goal: { targetValueUsd: 800, targetDate: null },
      activePortfolios: 2,
      totalPortfolios: 3,
    });
    const aggregateModel = buildPortfolioGoalCardModel({
      scope: 'aggregate',
      summary: aggregate,
      goal: { targetValueUsd: 2000, targetDate: null },
      activePortfolios: 2,
      totalPortfolios: 3,
    });

    expect(selectedModel).toMatchObject({
      scope: 'selected',
      currentValue: 400,
      assetCount: 1,
      activePortfolios: 2,
      totalPortfolios: 3,
    });
    expect(selectedModel.goal.targetValueUsd).toBe(800);
    expect(aggregateModel).toMatchObject({
      scope: 'aggregate',
      currentValue: 1000,
      assetCount: 2,
      activePortfolios: 2,
      totalPortfolios: 3,
    });
    expect(aggregateModel.goal.targetValueUsd).toBe(2000);
  });

  it('resolves mascot state from the summary for the card\'s selected scope only', () => {
    const unavailableToday = stockSummary({ price: 110, previousClose: null });
    const selectedModel = buildPortfolioGoalCardModel({
      scope: 'selected',
      summary: {
        ...unavailableToday,
        todayChange: null,
        todayChangePercent: null,
        totalGainPercent: 12.51,
      },
      goal: { targetValueUsd: 800, targetDate: null },
      activePortfolios: 2,
      totalPortfolios: 2,
    });
    const aggregateModel = buildPortfolioGoalCardModel({
      scope: 'aggregate',
      summary: {
        ...unavailableToday,
        todayChange: null,
        todayChangePercent: null,
        totalGainPercent: -50,
      },
      goal: { targetValueUsd: 1600, targetDate: null },
      activePortfolios: 2,
      totalPortfolios: 2,
    });

    expect(selectedModel.mascot).toMatchObject({
      mood: 'strongGain',
      source: 'total',
      specialEvent: null,
      percent: 12.51,
    });
    expect(aggregateModel.mascot).toMatchObject({
      mood: 'heavyLoss',
      source: 'total',
      specialEvent: 'lossOver50',
      percent: -50,
    });
  });
});
