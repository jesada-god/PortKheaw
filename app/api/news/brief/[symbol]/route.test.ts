import { NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: { GEMINI_API_KEY: 'g' as string | undefined, GEMINI_MODEL: 'm', GEMINI_BRIEF_DAILY_LIMIT: 60 },
  guard: vi.fn(), write: vi.fn(), paused: vi.fn(), enabled: vi.fn(),
}));
vi.mock('@/src/config/env/server', () => ({ serverEnv: mocks.env }));
vi.mock('@/src/config/features', () => ({ newsIngestEnabled: mocks.enabled }));
vi.mock('@/src/lib/market-data/api-access', () => ({ guardAuthenticatedMarketRoute: mocks.guard }));
vi.mock('@/src/lib/news/ingest/write-brief', () => ({ writeSymbolBrief: mocks.write }));
vi.mock('@/src/lib/ops/store', () => ({ readAiPausedUntil: mocks.paused }));
vi.mock('@/src/lib/ops/record', () => ({ recordOpsEvent: vi.fn() }));
vi.mock('@/src/lib/news/store', async (original) => ({ ...await original<object>(), getNewsStore: () => ({}) }));

import { NewsStoreError } from '@/src/lib/news/store';
import { POST } from './route';

const post = (symbol = 'BRK-B') => POST(new Request('https://app.test/x', { method: 'POST' }), { params: Promise.resolve({ symbol }) });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.GEMINI_API_KEY = 'g';
  mocks.guard.mockResolvedValue({ refusal: null, userId: 'u' });
  mocks.enabled.mockReturnValue(true);
  mocks.paused.mockResolvedValue(null);
  mocks.write.mockResolvedValue({ brief: null, state: 'writing' });
});

it('writes for a signed-in reader, in the spelling the stories use, and is never cached', async () => {
  const response = await post();
  expect(await response.json()).toEqual({ brief: null, state: 'writing' });
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(mocks.write).toHaveBeenCalledWith('BRK.B', 'u', expect.objectContaining({ dailyLimit: 60 }));
});

it('refuses a signed-out reader and a bad ticker before any work', async () => {
  mocks.guard.mockResolvedValueOnce({ refusal: NextResponse.json({}, { status: 401 }), userId: null });
  expect((await post()).status).toBe(401);
  expect((await post('<script>')).status).toBe(400);
  expect(mocks.write).not.toHaveBeenCalled();
});

it('does nothing while the news job is off, the AI is paused, or there is no key', async () => {
  mocks.enabled.mockReturnValueOnce(false);
  expect((await (await post()).json()).state).toBe('idle');
  mocks.paused.mockResolvedValueOnce(Date.now() + 1);
  expect((await (await post()).json()).state).toBe('idle');
  mocks.env.GEMINI_API_KEY = undefined;
  expect((await (await post()).json()).state).toBe('idle');
  expect(mocks.write).not.toHaveBeenCalled();
});

it('is quiet before the migration, and says so when the database fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.write.mockRejectedValueOnce(new NewsStoreError('claim_news_symbol_brief', 'PGRST202'));
  expect((await post()).status).toBe(200);
  mocks.write.mockRejectedValueOnce(new NewsStoreError('claim_news_symbol_brief', '57014'));
  expect((await post()).status).toBe(502);
});
