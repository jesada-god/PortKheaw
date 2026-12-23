import { describe, expect, it } from 'vitest';
import { withinNewsWindow } from './window';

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
