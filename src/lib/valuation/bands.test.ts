import { beforeEach, expect, it, vi } from 'vitest';

const getState = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('./store', () => ({ getValuationStore: () => ({ getState }) }));
beforeEach(() => { vi.resetModules(); getState.mockReset(); });

it('answers for the listed stocks that have a range, reading once', async () => {
  getState.mockResolvedValue({ session: '2026-12-24', bands: { NVDA: [161, 379], 'BRK-B': [402, 678] } });
  const { loadValueBands } = await import('./bands');
  expect(await loadValueBands(['NVDA', 'BRK.B', 'SPY'])).toEqual({ NVDA: { low: 161, high: 379 }, 'BRK.B': { low: 402, high: 678 } });
  await loadValueBands(['NVDA']);
  expect(getState).toHaveBeenCalledTimes(1);
});

it('leaves the list standing when the database does not answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  getState.mockRejectedValue(new Error('down'));
  const { loadValueBands } = await import('./bands');
  expect(await loadValueBands(['NVDA'])).toEqual({});
});
