import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const guard = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/market-data/api-access', () => ({ guardAuthenticatedMarketRoute: guard }));
vi.mock('@/src/lib/financials/service', () => ({ loadCompanyFinancials: load }));

import { GET } from './route';

const call = (symbol: string) => GET(new Request('http://test.local'), { params: Promise.resolve({ symbol }) });

describe('company accounts route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guard.mockResolvedValue({ refusal: null, userId: 'reader' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('refuses a signed-out caller before asking for anything', async () => {
    guard.mockResolvedValue({ refusal: NextResponse.json({}, { status: 401 }), userId: null });
    expect((await call('NVDA')).status).toBe(401);
    expect(load).not.toHaveBeenCalled();
  });

  it('answers an unavailable company as an answer, not an error', async () => {
    load.mockResolvedValue({ status: 'unavailable', reason: 'not-listed' });
    const response = await call('NVDA');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { status: 'unavailable', reason: 'not-listed' } });
  });

  it('does not let a failure be cached or leak its cause', async () => {
    load.mockRejectedValue(new Error('internal detail'));
    const response = await call('NVDA');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).not.toContain('internal detail');
  });

  it('rejects a malformed symbol', async () => {
    expect((await call('../../x')).status).toBe(400);
    expect(load).not.toHaveBeenCalled();
  });
});
