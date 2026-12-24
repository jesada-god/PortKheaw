import { describe, expect, it, vi } from 'vitest';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { isEarningsDateConfirmed, loadEarningsDateNotice } from './confirmation';

describe('earnings date confirmation', () => {
  it('confirms only the same date explicitly marked as final', () => {
    expect(isEarningsDateConfirmed('2027-03-04', { date: '2027-03-04', isEstimate: false })).toBe(true);
    expect(isEarningsDateConfirmed('2027-03-04', { date: '2027-03-04', isEstimate: true })).toBe(false);
    expect(isEarningsDateConfirmed('2027-03-04', { date: '2027-03-04', isEstimate: null })).toBe(false);
    expect(isEarningsDateConfirmed('2027-03-04', { date: '2027-03-05', isEstimate: false })).toBe(false);
    expect(isEarningsDateConfirmed('2027-03-04', null)).toBe(false);
    expect(isEarningsDateConfirmed(null, null)).toBe(false);
  });

  it('asks once per symbol', async () => {
    const source = { getEarningsDate: vi.fn(async () => ({ date: '2027-03-04', isEstimate: false })) };
    const cache = new SharedRequestCache();
    await loadEarningsDateNotice('cost', { source, cache });
    await expect(loadEarningsDateNotice('COST', { source, cache }))
      .resolves.toEqual({ date: '2027-03-04', isEstimate: false });
    expect(source.getEarningsDate).toHaveBeenCalledTimes(1);
  });

  it('answers null, never an error, when the calendar fails or is slow', async () => {
    const failing = { getEarningsDate: async () => { throw new Error('down'); } };
    await expect(loadEarningsDateNotice('A', { source: failing, cache: new SharedRequestCache() })).resolves.toBeNull();
    const slow = { getEarningsDate: () => new Promise<never>(() => undefined) };
    await expect(loadEarningsDateNotice('B', { source: slow, cache: new SharedRequestCache(), waitMs: 5 }))
      .resolves.toBeNull();
  });
});
