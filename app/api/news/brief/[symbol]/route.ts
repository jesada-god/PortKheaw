import { NextResponse } from 'next/server';
import { serverEnv } from '@/src/config/env/server';
import { newsIngestEnabled } from '@/src/config/features';
import { guardAuthenticatedMarketRoute } from '@/src/lib/market-data/api-access';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { BRIEF_RESPONSE_SCHEMA, BRIEF_SYSTEM_INSTRUCTION } from '@/src/lib/news/ingest/brief';
import { createGeminiNewsCall, newsSummaryModel } from '@/src/lib/news/ingest/summarize';
import { writeSymbolBrief, type BriefAnswer } from '@/src/lib/news/ingest/write-brief';
import { getNewsStore, NewsStoreError } from '@/src/lib/news/store';
import { canonicalNewsSymbol } from '@/src/lib/news/symbols';
import { readAiPausedUntil } from '@/src/lib/ops/store';
import { watchRoute } from '@/src/lib/ops/watch-route';

export const runtime = 'nodejs';
export const maxDuration = 40;

const NOTHING: BriefAnswer = { brief: null, state: 'idle' };
const answer = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

/**
 * `POST /api/news/brief/{symbol}` — brings one stock's news summary up to date.
 *
 * THE ONE PAGE REQUEST THAT CAN REACH GEMINI ABOUT NEWS. The page calls it only
 * when `/api/news/summary/{symbol}` says there is news the summary has not seen.
 * It takes nothing from the caller but a ticker, needs a session because the
 * stock page is public, and the database bounds the spend: one writer at a time,
 * a wait between rewrites, and a daily allowance per account and in total.
 */
async function postHandler(request: Request, context: { params: Promise<{ symbol: string }> }) {
  const access = await guardAuthenticatedMarketRoute(request, 'news-brief');
  if (access.refusal) return access.refusal;
  const symbol = symbolSchema.safeParse((await context.params).symbol);
  if (!symbol.success) return answer({ ...NOTHING, error: { code: 'NEWS_INVALID_REQUEST' } }, 400);

  const store = getNewsStore();
  const apiKey = serverEnv.GEMINI_API_KEY;
  if (!store || !apiKey || !newsIngestEnabled() || await readAiPausedUntil() !== null) return answer(NOTHING);
  const model = newsSummaryModel();
  try {
    return answer(await writeSymbolBrief(canonicalNewsSymbol(symbol.data), access.userId!, {
      store, model, dailyLimit: serverEnv.GEMINI_BRIEF_DAILY_LIMIT,
      callModel: createGeminiNewsCall(apiKey, model, BRIEF_SYSTEM_INSTRUCTION, BRIEF_RESPONSE_SCHEMA),
    }));
  } catch (cause) {
    // The migration has not reached this database: there is no such feature yet.
    if (cause instanceof NewsStoreError && cause.missingSchema) return answer(NOTHING);
    console.error(JSON.stringify({ event: 'news_brief_error', detail: cause instanceof NewsStoreError ? cause.message : 'unknown error' }));
    return answer({ ...NOTHING, error: { code: 'NEWS_UNAVAILABLE' } }, 502);
  }
}

export const POST = watchRoute('news-brief', postHandler);
