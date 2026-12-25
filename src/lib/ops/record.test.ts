import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => Promise<void>> = [];
const after = vi.hoisted(() => vi.fn());
vi.mock('next/server', async (original) => ({ ...await original<object>(), after }));

import {
  flushOpsEvents, opsEventsEnabled, recordOpsEvent, resetOpsRecorder, withOpsTrace, WRITE_TIMEOUT_MS, type OpsBatch, type OpsWrite,
} from './record';

let batches: OpsBatch[];
const writer = vi.fn<OpsWrite>();

beforeEach(() => {
  batches = []; scheduled.length = 0;
  after.mockReset().mockImplementation((task: () => Promise<void>) => { scheduled.push(task); });
  writer.mockReset().mockImplementation(async (batch) => { batches.push(batch); return 'ok'; });
  resetOpsRecorder(writer);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

const price = (status: 'ok' | 'failed' = 'ok') => recordOpsEvent({ service: 'price', stage: 'quote', status, ms: 100, code: status === 'failed' ? 'timeout' : null });

describe('it costs the reader nothing', () => {
  it('writes only after the response, once for many events', async () => {
    price(); price();
    expect(writer).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]!();
    expect(writer).toHaveBeenCalledTimes(1);
  });

  it('survives being called where there is no request', async () => {
    after.mockImplementation(() => { throw new Error('outside a request scope'); });
    expect(() => price()).not.toThrow();
    await flushOpsEvents();
    expect(batches[0]!.p_events).toHaveLength(1);
  });

  it('gives up on a store that hangs, and says so in the next batch', async () => {
    vi.useFakeTimers();
    writer.mockImplementationOnce(() => new Promise(() => undefined));
    price();
    const flushing = flushOpsEvents();
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    await flushing;
    await flushOpsEvents();
    expect(batches[0]!.p_events).toMatchObject([{ service: 'db', status: 'failed' }]);
  });

  it('swallows a store that throws', async () => {
    writer.mockRejectedValueOnce(new Error('down'));
    price();
    await expect(flushOpsEvents()).resolves.toBeUndefined();
  });

  it('stops trying for a while when the tables do not exist', async () => {
    writer.mockResolvedValue('missing');
    price();
    await flushOpsEvents();
    price();
    await flushOpsEvents();
    expect(writer).toHaveBeenCalledTimes(1);
  });

  it('holds at most 200 events', async () => {
    for (let index = 0; index < 500; index += 1) price();
    await flushOpsEvents();
    expect(batches[0]!.p_minutes.reduce((total, row) => total + Number(row.ok), 0)).toBe(200);
  });

  it('is switched off by the environment', () => {
    vi.stubEnv('OPS_EVENTS_ENABLED', 'false');
    expect(opsEventsEnabled()).toBe(false);
    price();
    expect(after).not.toHaveBeenCalled();
  });
});

describe('what is kept', () => {
  it('counts everything and keeps a few rows of what repeats', async () => {
    for (let index = 0; index < 20; index += 1) price();
    for (let index = 0; index < 20; index += 1) price('failed');
    await flushOpsEvents();
    const { p_events: rows, p_minutes: minutes } = batches[0]!;
    expect(rows.filter((row) => row.status === 'ok')).toHaveLength(3);
    expect(rows.filter((row) => row.status === 'failed')).toHaveLength(5);
    expect(minutes.reduce((total, row) => total + Number(row.ok) + Number(row.failed), 0)).toBe(40);
  });

  it('gives everything in one job the same trace', async () => {
    await withOpsTrace(async () => {
      recordOpsEvent({ service: 'news', stage: 'fetch', status: 'ok' });
      await Promise.resolve();
      recordOpsEvent({ service: 'gemini', stage: 'news-summary', status: 'ok' });
    });
    await flushOpsEvents();
    const traces = batches[0]!.p_events.map((row) => row.trace);
    expect(traces[0]).toBe(traces[1]);
  });

  it('never lets an address, a key or a mailbox through', async () => {
    recordOpsEvent({
      service: 'price', stage: 'Quote /AAPL?x=1', status: 'failed', code: 'bad code!', provider: 'Poly gon',
      message: 'GET https://api.example.com/v2?apiKey=SECRETKEY123 failed for reader@example.com with sk_live_abcdefgh',
      meta: { fetched: 3, ...({ email: 1, userId: 'x' } as object) },
    });
    await flushOpsEvents();
    const row = batches[0]!.p_events[0]!;
    expect(JSON.stringify(row)).not.toMatch(/SECRETKEY123|reader@|sk_live|api\.example|userId|"email"/);
    expect(row).toMatchObject({ stage: 'quote-aapl-x-1', code: 'bad_code_', provider: 'poly-gon', meta: { fetched: 3 } });
  });
});
