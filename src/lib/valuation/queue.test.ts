import { describe, expect, it } from 'vitest';
import { valuationWait, type QueueRow } from './queue';

const row = (change: Partial<QueueRow> = {}): QueueRow => ({ createdAt: '2026-12-26T10:00:00Z', digestAt: null, attempts: 0, nextAttemptAt: null, ...change });
const at = (time: string) => Date.parse(`2026-12-26T${time}Z`);

describe('valuationWait', () => {
  it.each([['10:00:00', '10:09'], ['10:07:59', '10:09'], ['10:08:00', '10:19'], ['10:29:00', '10:39']])('at %s promises the end of the next run, %s', (now, ready) => {
    expect(valuationWait(row(), at(now))).toEqual({ step: 'first', readyAt: `2026-12-26T${ready}:00.000Z` });
  });
  it('waits for the retry, then for the run after it', () => {
    const failed = row({ attempts: 2, nextAttemptAt: '2026-12-26T10:31:00Z' });
    expect(valuationWait(failed, at('10:12:00'))).toEqual({ step: 'retry', readyAt: '2026-12-26T10:39:00.000Z' });
    expect(valuationWait(failed, at('10:33:00'))).toEqual({ step: 'retry', readyAt: '2026-12-26T10:39:00.000Z' });
  });
  it('admits when it has taken longer than it should', () => {
    expect(valuationWait(row(), at('10:31:00')).step).toBe('late');
    expect(valuationWait(row({ digestAt: '2026-12-26T10:28:00Z' }), at('10:31:00')).step).toBe('first');
  });
  it('tells a recalculation and a full queue apart', () => {
    expect(valuationWait(row({ createdAt: '2026-01-01T00:00:00Z' }), at('10:00:00'), true).step).toBe('again');
    expect(valuationWait(null, at('10:00:00'))).toEqual({ step: 'full', readyAt: null });
  });
});
