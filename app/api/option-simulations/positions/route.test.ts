import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { heldOptionSchema } from '@/src/lib/options-simulator/held-options';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), createClient: vi.fn(), getAll: vi.fn(), ledger: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/subscription/server-entitlement', () => ({ guardRouteEntitlement: mocks.guard }));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/lib/portfolio/repository', () => ({ PortfolioRepository: class { getAll = mocks.getAll; } }));
vi.mock('@/src/lib/portfolio/options/calculations', async (original) => ({ ...await original<object>(), calculateOptionLedger: mocks.ledger }));

import { GET } from './route';

const position = { key: 'k1', underlyingSymbol: 'AAPL', contractSymbol: 'SECRET-SYMBOL', optionKind: 'call', side: 'short', strikePrice: 105, expirationDate: '2099-01-15', contracts: 2, multiplier: 100, averagePremium: 2.5, status: 'open' };
const request = () => GET();

describe('GET /api/option-simulations/positions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guard.mockResolvedValue({ denied: null, entitlement: { authenticated: true, tier: 'pro' } });
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } });
    mocks.getAll.mockResolvedValue([{ id: 'p1', name: 'หลัก', archivedAt: null, transactions: [] }]);
  });

  it('refuses Basic before touching the ledger', async () => {
    mocks.guard.mockResolvedValue({ denied: NextResponse.json({}, { status: 403 }), entitlement: null });
    expect((await request()).status).toBe(403);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('refuses a request without a session', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } });
    expect((await request()).status).toBe(401);
    expect(mocks.getAll).not.toHaveBeenCalled();
  });

  it('lists only open contracts with time left, soonest first, in the shape the page reads', async () => {
    mocks.ledger.mockReturnValue({ positions: [
      position,
      { ...position, key: 'k2', expirationDate: '2098-01-15' },
      { ...position, key: 'closed', status: 'closed' },
      { ...position, key: 'expired', expirationDate: '2020-01-15' },
    ] });
    const response = await request();
    const { data } = await response.json();
    expect(data.items.map((item: { id: string }) => item.id)).toEqual(['p1:k2', 'p1:k1']);
    expect(heldOptionSchema.array().safeParse(data.items).success).toBe(true);
    expect(data.items[0]).toMatchObject({ side: 'short', premium: 2.5, contracts: 2 });
    expect(response.headers.get('Cache-Control')).toContain('private');
  });

  it('leaves archived portfolios out', async () => {
    mocks.getAll.mockResolvedValue([{ id: 'p1', name: 'เก่า', archivedAt: '2026-01-01', transactions: [] }]);
    expect((await (await request()).json()).data.items).toEqual([]);
    expect(mocks.ledger).not.toHaveBeenCalled();
  });
});
