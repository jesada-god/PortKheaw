import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = { view: vi.fn(), request: vi.fn(), queue: vi.fn() };
const queued = { createdAt: '2026-12-26T10:00:00Z', digestAt: null, attempts: 0, nextAttemptAt: null };
const wait = { step: 'first', readyAt: '2026-12-26T10:09:00.000Z' };
const getStore = vi.fn();
vi.mock('@/src/lib/valuation/store', async (original) => ({ ...await original<object>(), getValuationStore: () => getStore() }));
const { GET } = await import('./route');

const call = (symbol: string) => GET(new Request('https://app.test/'), { params: Promise.resolve({ symbol }) });
beforeEach(() => { store.view.mockReset(); store.request.mockReset(); getStore.mockReset(); getStore.mockReturnValue(store); store.queue.mockReset(); store.queue.mockResolvedValue(queued); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T10:01:00Z') }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
    expect(await (await call('NEWCO')).json()).toEqual({ data: { result: null, reason, ...(reason === 'pending' ? { wait } : {}) } });
  });
  it('does not queue twice', async () => {
    store.view.mockResolvedValue({ result: null, computedAt: null });
    expect(await (await call('NEWCO')).json()).toEqual({ data: { result: null, reason: 'pending', wait } });
    expect(store.request).not.toHaveBeenCalled();
  });
  it('says when a failed reading is tried again, and nothing about the failure', async () => {
    store.view.mockResolvedValue({ result: null, computedAt: null });
    store.queue.mockResolvedValue({ ...queued, attempts: 1, nextAttemptAt: '2026-12-26T10:12:00Z', lastError: 'SEC responded 503' });
    const body = await (await call('NEWCO')).text();
    expect(JSON.parse(body).data.wait).toEqual({ step: 'retry', readyAt: '2026-12-26T10:19:00.000Z' });
    expect(body).not.toContain('SEC');
  });
  it('gives a time for a value being worked out again after a split', async () => {
    store.view.mockResolvedValue({ result: { status: 'unavailable', reason: 'pending' }, computedAt: 'then' });
    expect((await (await call('NEWCO')).json()).data.wait).toEqual({ ...wait, step: 'again' });
  });
  it('still answers when only the queue cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    store.view.mockResolvedValue({ result: null, computedAt: null });
    store.queue.mockRejectedValue(new Error('down'));
    expect(await (await call('NEWCO')).json()).toEqual({ data: { result: null, reason: 'pending' } });
  });
  it('is an error, not an empty answer, when the database is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    getStore.mockReturnValue(null);
    expect((await call('KO')).status).toBe(503);
    expect((await call('not a symbol!')).status).toBe(400);
  });
});
