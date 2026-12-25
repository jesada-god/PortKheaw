import { describe, expect, it } from 'vitest';
import { arrangeRows, moveWithin } from './order';
import { overviewPreview } from './overview-preview';

const row = (symbol: string, day: number, pinned = false) => ({ symbol, createdAt: `2026-01-0${day}T00:00:00.000Z`, pinned });
const names = (rows: { symbol: string }[]) => rows.map((item) => item.symbol).join(' ');

describe('arrangeRows', () => {
  const rows = [row('A', 1), row('B', 2), row('C', 3), row('D', 4)];

  it('follows the reader, with stocks they have not placed yet on top, newest first', () => {
    expect(names(arrangeRows(rows, ['B', 'A']))).toBe('D C B A');
    expect(names(rows)).toBe('A B C D');
  });

  it('ignores a symbol the list no longer holds', () => {
    expect(names(arrangeRows(rows, ['D', 'GONE', 'C', 'B', 'A']))).toBe('D C B A');
  });
});

describe('moveWithin', () => {
  const all = ['A', 'B', 'C', 'D', 'E'];

  it('takes the place it was dropped in', () => {
    expect(moveWithin(all, ['B', 'C', 'A', 'D', 'E'], 'A')).toEqual(['B', 'C', 'A', 'D', 'E']);
    expect(moveWithin(all, ['E', 'A', 'B', 'C', 'D'], 'E')).toEqual(['E', 'A', 'B', 'C', 'D']);
  });

  it('leaves the rows a filter hides where they were', () => {
    // Only A, C and E are shown.
    expect(moveWithin(all, ['C', 'A', 'E'], 'A')).toEqual(['B', 'C', 'A', 'D', 'E']);
    expect(moveWithin(all, ['E', 'A', 'C'], 'E')).toEqual(['E', 'A', 'B', 'C', 'D']);
  });
});

describe('the five on Home', () => {
  it('keep the reader\'s order, pinned ones still first and unplaced ones last', () => {
    const rows = [row('A', 1), row('B', 2, true), row('C', 3), row('D', 4, true), row('NEW', 5)];
    expect(names(overviewPreview(rows, ['D', 'C', 'B', 'A']))).toBe('D B C A NEW');
  });
});
