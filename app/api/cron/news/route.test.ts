import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  env: { CRON_SECRET: 'cron-secret', NEWS_INGEST_ENABLED: undefined as unknown, GEMINI_NEWS_DAILY_LIMIT: 200, GEMINI_API_KEY: 'g', GEMINI_MODEL: 'm' },
  run: vi.fn(async () => ({ fetched: 0, summarized: 0, errors: [] as string[] })), getStore: vi.fn(() => ({})),
  getProvider: vi.fn(), gemini: vi.fn(),
}));
vi.mock('@/src/config/env/server', () => ({ serverEnv: mocks.env }));
vi.mock('@/src/lib/news/ingest/run', () => ({ runNewsIngest: mocks.run }));
vi.mock('@/src/lib/news/store', () => ({ getNewsStore: mocks.getStore }));
vi.mock('@/src/lib/news/provider', () => ({ getNewsProvider: mocks.getProvider }));
vi.mock('@google/genai', () => ({ GoogleGenAI: mocks.gemini, Type: new Proxy({}, { get: (_target, key) => key }) }));

import { newsIngestEnabled } from '@/src/config/features';
import { GET } from './route';

vi.mock('@/src/config/features', () => ({ newsIngestEnabled: vi.fn(() => false) }));
const call = (secret?: string) => GET(new NextRequest('https://app.test/api/cron/news', secret ? { headers: { authorization: `Bearer ${secret}` } } : {}));

beforeEach(() => { vi.clearAllMocks(); vi.mocked(newsIngestEnabled).mockReturnValue(false); });

describe('GET /api/cron/news', () => {
  it('needs the cron secret', async () => {
    vi.mocked(newsIngestEnabled).mockReturnValue(true);
    expect((await call()).status).toBe(401);
    expect((await call('wrong')).status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
  });
  it('touches nothing while it is switched off', async () => {
    const response = await call('cron-secret');
    expect([response.status, await response.json()]).toEqual([200, { data: { status: 'disabled' } }]);
    for (const spy of [mocks.run, mocks.getStore, mocks.getProvider, mocks.gemini]) expect(spy).not.toHaveBeenCalled();
  });
  it('runs once it is switched on', async () => {
    vi.mocked(newsIngestEnabled).mockReturnValue(true);
    expect(await (await call('cron-secret')).json()).toMatchObject({ data: { status: 'ran' } });
    expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({ dailyLimit: 200, model: 'm' }));
  });
});
