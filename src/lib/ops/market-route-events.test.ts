import { beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => vi.fn());
vi.mock('./record', () => ({ recordOpsEvent: record }));

import { MarketDataError } from '@/src/lib/market-data/errors';
import {
  companyProfileMarketDataResponse, historicalMarketDataResponse, marketDataResponse, observedMarketDataResponse,
} from '@/src/lib/market-data/route';

const freshness = { status: 'live', asOf: null, maxAgeSeconds: null };
const good = async () => ({ data: {}, freshness, retryAfterSeconds: 0 }) as never;
const bad = async () => { throw new MarketDataError('timeout', 'late'); };
const request = { headers: new Headers() };
const web = () => record.mock.calls.map(([event]) => [event.service, event.stage, event.status]);

beforeEach(() => record.mockReset());

describe('what a market route writes down', () => {
  // Counting only the failures of a route makes the web look entirely broken after one.
  it.each([
    ['history', 'market/history', historicalMarketDataResponse],
    ['profile', 'market/profile', companyProfileMarketDataResponse],
    ['search', 'market/search', (run: typeof good) => marketDataResponse(run, { route: '/api/market/search' })],
    ['quote', 'market/quote', (run: typeof good) => observedMarketDataResponse(request, { route: '/api/market/quote/[symbol]', symbol: null }, run)],
  ])('counts %s once whether it worked or not', async (_name, stage, respond) => {
    await respond(good);
    expect(web()).toEqual([['web', stage, 'ok']]);
    record.mockReset();
    await respond(bad);
    expect(web()).toEqual([['web', 'market-api', 'failed']]);
  });
});
