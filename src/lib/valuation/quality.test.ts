import { describe, expect, it } from 'vitest';
import type { CompanyInput } from './engine';
import { knownBefore, earningsPoint, readCompanyFacts } from './facts';
import { companyFacts, yearsOf } from './fixtures';
import { groupGaps, qualityOf } from './quality';
import type { ValuationResult } from './types';

const DATE = '2025-06-30';
const input = (index: number, margin: number, profile: CompanyInput['profile'] = 'retail'): CompanyInput => {
  const read = readCompanyFacts(companyFacts(yearsOf(2018, 7, 0.05, { netIncome: margin })), []);
  if (read.status !== 'ok') throw new Error(read.status);
  const timeline = read.timeline.filter((item) => item.filedAt < DATE);
  return { symbol: `Q${index}`, cik: String(index), sic: '5311', profile, fundamentals: knownBefore(timeline, DATE)!, earnings: timeline.map(earningsPoint), closes: [], price: 20, date: DATE };
};

describe('quality beside others of its kind', () => {
  const group = Array.from({ length: 9 }, (_, index) => input(index, 0.02 * (index + 1)));
  it('places each figure among the others and leaves the company itself out', () => {
    const found = qualityOf(group);
    const margin = (symbol: string) => found.get(symbol)!.items.find((item) => item.id === 'margin');
    expect(margin('Q8')).toMatchObject({ place: 'high', middle: expect.closeTo(0.09, 6) });
    expect(margin('Q0')).toMatchObject({ place: 'low' });
    expect(margin('Q4')).toMatchObject({ place: 'middle' });
    expect(found.get('Q8')).toMatchObject({ kind: 'retail', companies: 9 });
  });
  it('says nothing of a small group or an unsorted company', () => {
    expect(qualityOf(group.slice(0, 5)).size).toBe(0);
    expect(qualityOf(group.map((item) => ({ ...item, profile: null }))).size).toBe(0);
  });
  it('measures a bank by its return on its own money, not by debt', () => {
    const ids = qualityOf(Array.from({ length: 9 }, (_, index) => input(index, 0.1, 'bank'))).get('Q1')!.items.map((item) => item.id);
    expect(ids).toContain('roe');
    expect(ids).not.toContain('debt');
  });
});

it('reads a whole kind\'s prices against its values', () => {
  const result = (price: number, banded = true) => ({ status: 'available', price, value: 100, ...(banded ? { band: { low: 80, high: 120 } } : {}) }) as unknown as ValuationResult;
  const gaps = groupGaps(new Map([['chip', [...Array.from({ length: 7 }, () => result(140)), result(900, false)]], ['lessor', [result(200)]]]));
  expect([...gaps]).toEqual([['chip', expect.closeTo(0.4, 10)]]);
});
