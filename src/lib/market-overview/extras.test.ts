import { describe, expect, it } from 'vitest';
import { testBoard } from '@/src/test/market-board';
import type { IndustryGroup, MarketBreadth } from '@/src/lib/overview/types';
import { comparePortfolio, comparisonSentence, currentBreadth, sectorEnds } from './extras';

const board = testBoard();
const summary = {
  todayChangePercent: 1.2 as number | null, todayChangeSource: 'live' as 'live' | 'snapshot', todayChangeAsOf: null as string | null,
  hasMissingPrices: false, holdings: [{ symbol: 'NVDA' }], optionPositions: [],
};
const compare = (patch: Partial<typeof summary> = {}, transactionDates: string[] = ['2026-12-20']) =>
  comparePortfolio({ board, summary: { ...summary, ...patch }, transactionDates });

describe('portfolio against the S&P 500', () => {
  it('compares one session with the same session', () => {
    expect(compare()).toMatchObject({ portfolioPercent: 1.2, date: '2026-12-23' });
    expect(compare({ todayChangeSource: 'snapshot', todayChangeAsOf: '2026-12-23' })).not.toBeNull();
    expect(compare({ todayChangeSource: 'snapshot', todayChangeAsOf: '2026-12-22' })).toBeNull();
  });

  it('is withheld when money or shares moved that day', () => {
    expect(compare({}, ['2026-12-23'])).toBeNull();
    // Entered after midnight in Bangkok, still inside the New York session.
    expect(compare({}, ['2026-12-24'])).toBeNull();
  });

  it('is withheld when it cannot be exact', () => {
    expect(compare({ hasMissingPrices: true })).toBeNull();
    expect(compare({ todayChangePercent: null })).toBeNull();
    expect(compare({ holdings: [] })).toBeNull();
    expect(compare({ holdings: [{ symbol: 'NVDA' }, { symbol: 'BTC-USD' }] })).toBeNull();
    expect(comparePortfolio({ board: null, summary, transactionDates: [] })).toBeNull();
  });

  it('says the gap the two printed numbers show', () => {
    const say = (portfolioPercent: number, indexPercent: number) =>
      comparisonSentence({ portfolioPercent, indexPercent, date: '2026-12-23' });
    expect(say(1.2, 0.58)).toBe('พอร์ตทำได้ดีกว่า S&P 500 อยู่ 0.62 จุดเปอร์เซ็นต์');
    expect(say(-1, 0.5)).toBe('พอร์ตทำได้น้อยกว่า S&P 500 อยู่ 1.50 จุดเปอร์เซ็นต์');
    expect(say(0.6, 0.58)).toBe('พอร์ตขยับใกล้เคียงกับ S&P 500');
  });
});

describe('breadth and sectors', () => {
  const breadth = { status: 'ready', tradingDate: '2026-12-23' } as MarketBreadth;
  it('shows breadth only for the session on the cards', () => {
    expect(currentBreadth(board, breadth)).toBe(breadth);
    expect(currentBreadth(board, { ...breadth, tradingDate: '2026-12-22' })).toBeNull();
    expect(currentBreadth(board, { ...breadth, status: 'partial' })).toBeNull();
  });

  it('needs enough groups, all from that session', () => {
    const groups = [2, -1, 0.5, 3, -2].map((returnPercent, index) => ({
      slug: `g${index}`, name: `G${index}`, nameTh: null, returnPercent, updatedAt: '2026-12-23T19:00:00.000Z',
    })) as unknown as IndustryGroup[];
    expect(sectorEnds(board, groups, 'ready')).toMatchObject({ best: { slug: 'g3' }, worst: { slug: 'g4' } });
    expect(sectorEnds(board, groups.slice(1), 'ready')).toBeNull();
    expect(sectorEnds(board, groups, 'refreshing')).toBeNull();
    expect(sectorEnds(board, groups.map((group) => ({ ...group, updatedAt: '2026-12-22T19:00:00.000Z' })), 'ready')).toBeNull();
  });
});
