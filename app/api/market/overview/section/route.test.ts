import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const services = vi.hoisted(() => ({
  loadHomeMarketBoard: vi.fn(),
  loadIndustryDashboard: vi.fn(),
  loadWatchlistPrices: vi.fn(),
  loadMarketBreadth: vi.fn(),
}));
const access = vi.hoisted(() => ({
  guardAuthenticatedMarketRoute: vi.fn(),
}));

vi.mock('@/src/lib/market-data/api-access', () => access);
vi.mock('@/src/lib/overview/service', () => services);
vi.mock('@/src/lib/overview/market-breadth', () => ({
  loadMarketBreadth: services.loadMarketBreadth,
}));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: vi.fn(async () => null) }));
vi.mock('@/src/lib/watchlist/repository', () => ({
  WatchlistRepository: class {
    async getDefault() { return { items: [] }; }
  },
}));

vi.mock('@/src/lib/market-overview/board', () => services);
import { GET } from './route';

function request(section: string) {
  return new NextRequest(`http://localhost/api/market/overview/section?section=${section}`);
}

describe('overview section retry route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.guardAuthenticatedMarketRoute.mockResolvedValue({ refusal: null, userId: 'user-1' });
    services.loadHomeMarketBoard.mockResolvedValue({ items: {} });
    services.loadIndustryDashboard.mockResolvedValue({
      industries: [{ slug: 'semiconductors' }],
      breadth: { validCount: 12 },
      state: 'ready',
      classificationUpdatedAt: '2026-07-31T04:40:43.000Z',
      quotesUpdatedAt: '2026-07-31T14:00:00.000Z',
      candidateCount: 285,
      completedCount: 282,
      deadlineReached: false,
    });
    services.loadWatchlistPrices.mockResolvedValue([]);
    services.loadMarketBreadth.mockResolvedValue({ validCount: 1_000 });
  });

  it('returns only the requested batch section', async () => {
    const response = await GET(request('industries'));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.data).toMatchObject({
      section: 'industries',
      value: [{ slug: 'semiconductors' }],
      related: {
        industryData: {
          state: 'ready',
          candidateCount: 285,
          completedCount: 282,
        },
      },
    });
    expect(services.loadHomeMarketBoard).not.toHaveBeenCalled();
    expect(services.loadIndustryDashboard).toHaveBeenCalledTimes(1);
  });

  it('loads breadth through its independent batch snapshot service', async () => {
    const response = await GET(request('breadth'));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.data).toMatchObject({
      section: 'breadth',
      value: { validCount: 1_000 },
    });
    expect(services.loadMarketBreadth).toHaveBeenCalledTimes(1);
    expect(services.loadIndustryDashboard).not.toHaveBeenCalled();
  });

  it('isolates a provider failure behind safe copy', async () => {
    services.loadHomeMarketBoard.mockRejectedValue(new Error('raw upstream endpoint failed'));
    const response = await GET(request('market'));
    const body = JSON.stringify(await response.json());
    expect(response.status).toBe(503);
    expect(body).toContain('ข้อมูลส่วนนี้ยังไม่พร้อม');
    expect(body).not.toContain('raw upstream');
  });

  it('refuses a signed-out caller before any forced provider refresh', async () => {
    access.guardAuthenticatedMarketRoute.mockResolvedValue({
      refusal: NextResponse.json({ data: null }, { status: 401 }),
      userId: null,
    });
    const response = await GET(request('industries'));
    expect(response.status).toBe(401);
    expect(services.loadIndustryDashboard).not.toHaveBeenCalled();
    expect(services.loadHomeMarketBoard).not.toHaveBeenCalled();
  });

  it('rejects unknown sections without calling a provider', async () => {
    const response = await GET(request('portfolio'));
    expect(response.status).toBe(400);
    expect(services.loadHomeMarketBoard).not.toHaveBeenCalled();
    expect(services.loadIndustryDashboard).not.toHaveBeenCalled();
  });
});
