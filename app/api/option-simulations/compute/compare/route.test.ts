import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), request: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/subscription/server-entitlement', () => ({ guardRouteEntitlement: mocks.guard }));
vi.mock('@/src/lib/subscription/account-access', () => ({ resolveRequestAccountAccess: async () => ({ userId: 'u1' }) }));
vi.mock('@/src/lib/security/request-guard', () => ({ guardApiRequest: mocks.request }));

import { computeWhatIf } from '@/src/lib/options-simulator/server-compute';
import { POST } from './route';

const input = (strike: number) => ({
  symbol: 'TEST', spot: 100, valuationDate: '2026-01-01', stockQuantity: 0, cashPosition: 0,
  legs: [{ id: 'leg-1', kind: 'call' as const, side: 'buy' as const, quantity: 1, strike, expiration: '2027-01-01', entryPremium: 10, impliedVolatility: 0.2, multiplier: 100, fees: 0, style: 'european' as const }],
  scenario: { targetPrice: 110, targetDate: '2026-06-01', volatilityShift: 0, rate: 0, dividendYield: 0 },
});
const post = (body: unknown) => POST(new Request('https://portkheaw.vercel.app/api/option-simulations/compute/compare', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/option-simulations/compute/compare', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guard.mockResolvedValue({ denied: null, entitlement: { authenticated: true, tier: 'pro' } });
    mocks.request.mockResolvedValue({ refusal: null });
  });

  it('refuses Basic', async () => {
    mocks.guard.mockResolvedValue({ denied: NextResponse.json({}, { status: 403 }), entitlement: null });
    expect((await post({ inputs: [input(100)] })).status).toBe(403);
    expect(mocks.guard).toHaveBeenCalledWith('simulator.what_if');
  });

  it('shares the calculation allowance and counts as one request', async () => {
    await post({ inputs: [input(95), input(100), input(105)] });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][1]).toMatchObject({ abuseClass: 'expensive', scope: 'simulator.compute', userId: 'u1' });
  });

  it('returns exactly what the single calculation returns, in order', async () => {
    const response = await post({ inputs: [input(95), input(105)] });
    expect(response.status).toBe(200);
    expect((await response.json()).data.valuations).toEqual(JSON.parse(JSON.stringify([computeWhatIf(input(95)).valuation, computeWhatIf(input(105)).valuation])));
  });

  it('refuses more than three contracts and malformed input', async () => {
    expect((await post({ inputs: [95, 100, 105, 110].map(input) })).status).toBe(400);
    expect((await post({ inputs: [] })).status).toBe(400);
    expect((await post({ inputs: [{ ...input(100), spot: -1 }] })).status).toBe(400);
  });
});
