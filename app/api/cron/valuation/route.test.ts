import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ CRON_SECRET: 'secret', ALPACA_API_KEY_ID: 'id', ALPACA_API_SECRET_KEY: 'key', SEC_USER_AGENT: 'agent' }) as Record<string, string | undefined>);
const run = vi.hoisted(() => vi.fn());
vi.mock('@/src/config/env/server', () => ({ serverEnv: env }));
vi.mock('@/src/lib/valuation/job', () => ({ runValuationJob: run }));
vi.mock('@/src/lib/valuation/store', async (original) => ({ ...await original<object>(), getValuationStore: () => ({}) }));
const { GET } = await import('./route');

const call = (token?: string) => GET(new NextRequest('https://app.test/api/cron/valuation', { headers: token ? { authorization: `Bearer ${token}` } : {} }));
beforeEach(() => {
  run.mockReset();
  for (const method of ['info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
});
afterEach(() => { env.SEC_USER_AGENT = 'agent'; vi.restoreAllMocks(); });

describe('GET /api/cron/valuation', () => {
  it('runs only for the scheduler', async () => {
    expect((await call()).status).toBe(401);
    expect((await call('wrong!')).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
    run.mockResolvedValue({ valued: 3 });
    expect(await (await call('secret')).json()).toEqual({ data: { valued: 3 } });
  });
  it('says which setting is missing, by name and never by value', async () => {
    env.SEC_USER_AGENT = undefined;
    expect((await call('secret')).status).toBe(503);
    const line = vi.mocked(console.warn).mock.calls[0]![0] as string;
    expect(JSON.parse(line)).toMatchObject({ event: 'valuation_not_configured', accounts: false, prices: true });
    expect(line).not.toContain('secret');
  });
  it('logs why a run failed', async () => {
    run.mockRejectedValue(new Error('prices are down'));
    expect((await call('secret')).status).toBe(503);
    expect(vi.mocked(console.error).mock.calls[0]![0]).toContain('prices are down');
  });
});
