import { describe, expect, it } from 'vitest';
import { loadShareSplits } from './splits';

const http = (splits: Array<[string, number, number]>) => ({
  json: async () => ({ chart: { result: [{ events: { splits: Object.fromEntries(splits.map(([date, numerator, denominator]) => {
    const seconds = Date.parse(`${date}T13:30:00Z`) / 1000;
    return [String(seconds), { date: seconds, numerator, denominator }];
  })) } }] } }),
}) as unknown as Parameters<typeof loadShareSplits>[1];

describe('share splits', () => {
  it('reads splits and reverse splits, newest first', async () => {
    expect(await loadShareSplits('TEST', http([['2021-07-20', 4, 1], ['2024-06-10', 10, 1], ['2023-01-05', 1, 20]]))).toEqual([
      { date: '2024-06-10', ratio: 10 }, { date: '2023-01-05', ratio: 0.05 }, { date: '2021-07-20', ratio: 4 },
    ]);
  });
  it('ignores a spin-off, which changes the price but not the share count', async () => {
    expect(await loadShareSplits('TEST', http([['2023-01-04', 1281, 1000]]))).toEqual([]);
  });
  it('fails when there is no answer, rather than claiming there were no splits', async () => {
    const empty = { json: async () => ({ chart: { result: null } }) } as unknown as Parameters<typeof loadShareSplits>[1];
    await expect(loadShareSplits('TEST', empty)).rejects.toThrow();
  });
});
