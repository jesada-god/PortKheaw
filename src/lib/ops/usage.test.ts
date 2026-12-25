import { beforeEach, describe, expect, it, vi } from 'vitest';

const after = vi.hoisted(() => vi.fn());
vi.mock('next/server', async (original) => ({ ...await original<object>(), after }));

import { countingFetch, flushUsage, resetUsageCounter } from './usage';
import { usageLimits, usageProviderOf } from './usage-catalog';
import { usageRows } from './usage-view';

const totals = new Map<string, number>();
const writer = vi.fn(async (bucket: string, amount: number) => { totals.set(bucket, (totals.get(bucket) ?? 0) + amount); return true; });

beforeEach(() => {
  totals.clear();
  writer.mockClear();
  after.mockReset();
  resetUsageCounter(writer);
});

const answering = (status: number) => countingFetch(vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch);

describe('counting requests', () => {
  it('counts each request, retries included, and writes once after the response', async () => {
    const ask = answering(200);
    await ask('https://www.alphavantage.co/query?apikey=secret');
    await ask(new URL('https://www.alphavantage.co/query'));
    await ask(new Request('https://query1.finance.yahoo.com/v8/finance/chart/AAPL'));
    expect(after).toHaveBeenCalledTimes(1);
    expect(writer).not.toHaveBeenCalled();
    await after.mock.calls[0]![0]();
    expect(Object.fromEntries(totals)).toEqual({ 'use:alpha-vantage': 2, 'use:yahoo': 1 });
  });

  it('counts refusals and outages apart, but not a plain "not found"', async () => {
    await answering(429)('https://api.polygon.io/v2');
    await answering(404)('https://img.logo.dev/ticker/ZZZZ');
    const down = countingFetch(vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    await expect(down('https://api.polygon.io/v2')).rejects.toThrow('offline');
    await flushUsage();
    expect(Object.fromEntries(totals)).toEqual({ 'use:polygon': 2, 'bad:polygon': 2, 'use:logo-dev': 1 });
  });

  it('leaves everything else alone', async () => {
    const answer = await answering(200)('https://example.supabase.co/rest/v1/rpc/x');
    expect(answer.status).toBe(200);
    await answering(200)('/relative');
    expect(after).not.toHaveBeenCalled();
  });

  it('works outside a request and keeps a count the database refused', async () => {
    after.mockImplementation(() => { throw new Error('outside a request scope'); });
    writer.mockResolvedValueOnce(false);
    await answering(200)('https://api.polygon.io/v2');
    await flushUsage();
    expect(totals.size).toBe(0);
    await flushUsage();
    expect(totals.get('use:polygon')).toBe(1);
  });
});

it('is not fooled by a look-alike host', () => {
  expect(usageProviderOf('data.sec.gov')).toBe('sec');
  expect(usageProviderOf('polygon.io.evil.example')).toBeNull();
  expect(usageProviderOf('notpolygon.io')).toBeNull();
});

it('takes confirmed limits from the environment and ignores what it cannot read', () => {
  expect(Object.fromEntries(usageLimits('fmp=250, polygon=x,nobody=5,alpha-vantage=500'))).toEqual({ fmp: 250, 'alpha-vantage': 500 });
  expect(Object.fromEntries(usageLimits(undefined))).toEqual({ 'alpha-vantage': 25 });
});

it('puts the service nearest its limit first and averages only days that were counted', () => {
  const rows = [
    { bucket: 'use:yahoo', day: '2026-12-25', used: 900 }, { bucket: 'use:yahoo', day: '2026-12-24', used: 600 },
    { bucket: 'use:yahoo', day: '2026-12-23', used: 300 },
    { bucket: 'use:alpha-vantage', day: '2026-12-25', used: 21 }, { bucket: 'bad:alpha-vantage', day: '2026-12-25', used: 2 },
    { bucket: 'gemini', day: '2026-12-22', used: 200 },
  ];
  expect(usageRows(rows, '2026-12-25', new Map([['alpha-vantage', 25]]))).toEqual([
    { id: 'alpha-vantage', name: 'Alpha Vantage', today: 21, failedToday: 2, usual: 0, limit: 25 },
    { id: 'yahoo', name: 'Yahoo', today: 900, failedToday: 0, usual: 450, limit: null },
  ]);
});
