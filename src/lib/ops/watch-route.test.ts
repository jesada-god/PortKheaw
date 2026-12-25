import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.hoisted(() => vi.fn());
vi.mock('./record', () => ({ recordOpsEvent: record }));
import { watchRoute } from './watch-route';

beforeEach(() => record.mockReset());

describe('watching a route', () => {
  it('returns the very answer it was given and counts it by its status', async () => {
    const seen: string[] = [];
    for (const status of [200, 401, 404, 429, 503]) {
      const answer = new Response(null, { status });
      expect(await watchRoute('stock-plans', async (_name: string) => answer)('x')).toBe(answer);
      seen.push(`${record.mock.lastCall![0].status} ${record.mock.lastCall![0].code}`);
    }
    expect(seen).toEqual(['ok null', 'skipped null', 'skipped null', 'skipped null', 'failed http_503']);
  });
  it('lets an exception through for the server to record', async () => {
    await expect(watchRoute('x', async () => { throw new Error('boom'); })()).rejects.toThrow('boom');
    expect(record).not.toHaveBeenCalled();
  });
  // The gap this closes: a page of the product could fail for everybody and the web stayed "no data".
  it.each([
    'analytics/financials/[symbol]', 'analytics/key-statistics/[symbol]', 'analytics/options-signal/[symbol]', 'analytics/valuation/[symbol]',
    'market/chart-levels', 'market/fx', 'market/industry/[slug]/chart', 'market/overview/section', 'market/session/[symbol]',
    'stock-context/[symbol]', 'account-state', 'stock-plans', 'stock-plans/[id]', 'tools/planner-price/[symbol]', 'option-simulations',
    'option-simulations/[id]', 'option-simulations/compute/what-if', 'option-simulations/compute/compare', 'option-simulations/positions', 'option-simulations/compute/monte-carlo', 'translate/company-profile',
  ])('%s is watched', (route) => {
    const source = readFileSync(`app/api/${route}/route.ts`, 'utf8');
    expect(source).toContain('watchRoute(');
    expect(source).not.toMatch(/export async function (GET|POST|PUT|DELETE)/);
  });
});
