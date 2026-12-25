import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/src/config/env/server';
import { newsIngestEnabled } from '@/src/config/features';
import { OVERVIEW_RESPONSE_SCHEMA, OVERVIEW_SYSTEM_INSTRUCTION } from '@/src/lib/news/ingest/overview';
import { runNewsIngest } from '@/src/lib/news/ingest/run';
import { createGeminiNewsCall, newsSummaryModel } from '@/src/lib/news/ingest/summarize';
import { MARKET_LEADERS } from '@/src/lib/news/market-list';
import { getNewsProvider } from '@/src/lib/news/provider';
import { observeJob } from '@/src/lib/ops/job';
import { readAiPausedUntil } from '@/src/lib/ops/store';
import { NEWSAPI_DAILY_LIMIT } from '@/src/lib/news/providers/newsapi';
import { getNewsStore } from '@/src/lib/news/store';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * THE NEWS TICK: the only place that calls the news provider or asks Gemini
 * about news. Scheduled from Supabase pg_cron by `start_news_ingest_cron()` in
 * `202612240004_news_ingest_cron.sql`, never from `vercel.json`.
 */
function authorized(request: NextRequest): boolean {
  const expected = serverEnv.CRON_SECRET;
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected); const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!newsIngestEnabled()) return NextResponse.json({ data: { status: 'disabled' } });
  return observeJob('news', async (outcome) => {
    const store = getNewsStore();
    if (!store) return NextResponse.json({ error: 'News ingest is not configured' }, { status: 503 });
    const model = newsSummaryModel();
    const report = await runNewsIngest({
      store,
      getProvider: () => getNewsProvider(async () => await store.reserveQuota('newsapi', NEWSAPI_DAILY_LIMIT, 1) === 1),
      aiPaused: await readAiPausedUntil() !== null,
      callModel: serverEnv.GEMINI_API_KEY ? createGeminiNewsCall(serverEnv.GEMINI_API_KEY, model) : null,
      callOverview: serverEnv.GEMINI_API_KEY
        ? createGeminiNewsCall(serverEnv.GEMINI_API_KEY, model, OVERVIEW_SYSTEM_INSTRUCTION, OVERVIEW_RESPONSE_SCHEMA) : null,
      alwaysFollow: MARKET_LEADERS,
      model,
      dailyLimit: serverEnv.GEMINI_NEWS_DAILY_LIMIT,
    });
    if (report.errors.length) outcome({ status: report.fetched + report.summarized > 0 ? 'partial' : 'failed', code: 'step_failed' });
    return NextResponse.json({ data: { status: 'ran', ...report } });
  });
}
