import { describe, expect, it } from 'vitest';
import { mentionsAnySymbol, withinNewsWindow } from './window';

const now = new Date('2026-12-24T12:00:00.000Z');

describe('withinNewsWindow', () => {
  it('keeps the last 48 hours and drops anything older or unreadable', () => {
    const kept = withinNewsWindow([
      { id: 'a', publishedAt: '2026-12-24T11:00:00.000Z' },
      { id: 'b', publishedAt: '2026-12-22T12:00:00.000Z' },
      { id: 'c', publishedAt: '2026-12-22T11:59:59.000Z' },
      { id: 'd', publishedAt: 'not a date' },
    ], now);
    expect(kept.map((item) => item.id)).toEqual(['a', 'b']);
  });
});

describe('mentionsAnySymbol', () => {
  it('matches a ticker as a whole word, in capitals only', () => {
    expect(mentionsAnySymbol('ASTS shares jump after launch', ['ASTS'])).toBe(true);
    expect(mentionsAnySymbol('หุ้น NVDA ร่วง 3%', ['NVDA'])).toBe(true);
    expect(mentionsAnySymbol('Fed holds rates on hold', ['ON'])).toBe(false);
    expect(mentionsAnySymbol('ASTSX fund', ['ASTS'])).toBe(false);
    expect(mentionsAnySymbol('BRK.B rises', ['BRK.B'])).toBe(true);
  });
});
