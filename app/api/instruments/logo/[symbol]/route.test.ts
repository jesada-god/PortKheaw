import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), refresh: vi.fn(), after: vi.fn() }));

vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(), after: mocks.after,
}));
vi.mock('@/src/lib/instruments/logo-service', () => ({
  getLogoFiles: () => ({ resolve: mocks.resolve, refresh: mocks.refresh }),
}));
vi.mock('@/src/lib/security/request-guard', () => ({ guardBurst: () => null }));

import { GET } from './route';

const get = (symbol: string, query = '') => GET(
  new NextRequest(`https://app.test/api/instruments/logo/x${query}`),
  { params: Promise.resolve({ symbol }) },
);
const found = { status: 'found', version: 'abc', bytes: new Uint8Array([1, 2]), refreshDue: false };

beforeEach(() => vi.resetAllMocks());

describe('GET /api/instruments/logo/[symbol]', () => {
  it('lets a browser keep a versioned logo for 30 days', async () => {
    mocks.resolve.mockResolvedValue(found);
    const response = await get('nvda', '?v=abc');
    expect(mocks.resolve).toHaveBeenCalledWith('NVDA');
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('cache-control')).toBe('public, max-age=2592000, immutable');
  });

  it('caches an unversioned or outdated address only briefly', async () => {
    mocks.resolve.mockResolvedValue(found);
    for (const query of ['', '?v=old']) {
      expect((await get('NVDA', query)).headers.get('cache-control')).toContain('max-age=300,');
    }
  });

  it('refreshes after answering, never in front of the reader', async () => {
    mocks.resolve.mockResolvedValue({ ...found, refreshDue: true });
    expect((await get('NVDA')).status).toBe(200);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it('asks again by itself for a logo still being drawn, and only then', async () => {
    vi.useFakeTimers();
    mocks.refresh.mockResolvedValue(undefined);
    mocks.resolve.mockResolvedValue({ status: 'none', retryAfterMs: 30_000, reason: 'lookup-http-202' });
    expect((await get('RKLB')).headers.get('cache-control')).toContain('max-age=30,');
    const work = mocks.after.mock.calls[0]![0]() as Promise<void>;
    expect(mocks.refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(31_000);
    await work;
    expect(mocks.refresh).toHaveBeenCalledWith('RKLB');
    vi.useRealTimers();
    for (const none of [{ retryAfterMs: 3_600_000, reason: 'lookup-http-202' }, { retryAfterMs: 20_000, reason: 'missing' }]) {
      mocks.resolve.mockResolvedValue({ status: 'none', ...none });
      await get('RKLB');
    }
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it('refuses a malformed ticker before touching storage', async () => {
    for (const bad of ['../secret', '^GSPC', 'A'.repeat(21)]) expect((await get(bad)).status).toBe(400);
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it('answers 404 briefly for no logo, and an uncached 503 for a storage outage', async () => {
    mocks.resolve.mockResolvedValueOnce({ status: 'none', retryAfterMs: 86_400_000, reason: 'missing' });
    const missing = await get('NVDA');
    expect([missing.status, missing.headers.get('cache-control')])
      .toEqual([404, 'public, max-age=300, s-maxage=300']);
    expect(missing.headers.get('x-logo-reason')).toBe('missing');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.resolve.mockRejectedValueOnce(new Error('down'));
    const outage = await get('NVDA');
    expect([outage.status, outage.headers.get('cache-control')]).toEqual([503, 'no-store']);
  });
});
