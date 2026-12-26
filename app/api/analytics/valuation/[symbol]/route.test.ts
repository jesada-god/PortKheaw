import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = { view: vi.fn(), request: vi.fn() };
const getStore = vi.fn();
vi.mock('@/src/lib/valuation/store', async (original) => ({ ...await original<object>(), getValuationStore: () => getStore() }));
const { GET } = await import('./route');

const call = (symbol: string) => GET(new Request('https://app.test/'), { params: Promise.resolve({ symbol }) });
beforeEach(() => { store.view.mockReset(); store.request.mockReset(); getStore.mockReset(); getStore.mockReturnValue(store); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('GET /api/analytics/valuation/[symbol]', () => {
  it('answers from the stored row and calls nobody else', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    store.view.mockResolvedValue({ result: { status: 'available', value: 10 }, computedAt: 'now' });
    const response = await call('brk.b');
    expect(await response.json()).toEqual({ data: { result: { status: 'available', value: 10 }, computedAt: 'now', history: null } });
    expect(store.view).toHaveBeenCalledWith('BRK-B');
    expect(store.request).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('adds the past of a stock that has one, on today\'s share count', async () => {
    const read = async (splitSinceHistory?: number) => {
      store.view.mockResolvedValue({ result: { status: 'available', value: 10, splitSinceHistory }, computedAt: 'now' });
      return (await (await call('NVDA')).json()).data.history.points.at(-1).price as number;
    };
    expect(await read(2)).toBeCloseTo(await read() / 2, 8);
  });
  it.each([['queued', 'pending'], ['fund', 'fund'], ['unknown', 'no-statements']])('turns %s into %s for a stock never valued', async (answer, reason) => {
    store.view.mockResolvedValue(null);
    store.request.mockResolvedValue(answer);
    expect(await (await call('NEWCO')).json()).toEqual({ data: { result: null, reason } });
  });
  it('does not queue twice', async () => {
    store.view.mockResolvedValue({ result: null, computedAt: null });
    expect(await (await call('NEWCO')).json()).toEqual({ data: { result: null, reason: 'pending' } });
    expect(store.request).not.toHaveBeenCalled();
  });
  it('is an error, not an empty answer, when the database is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    getStore.mockReturnValue(null);
    expect((await call('KO')).status).toBe(503);
    expect((await call('not a symbol!')).status).toBe(400);
  });
});
