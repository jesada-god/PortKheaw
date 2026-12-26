import { watchRoute } from '@/src/lib/ops/watch-route';
import { NextResponse } from 'next/server';
import { checkAnalyticsRateLimit } from '@/src/lib/analytics/rate-limit';
import { tickerKey } from '@/src/lib/financials/service';
import { hideDataSources } from '@/src/lib/market-data/public-source';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { historyOf } from '@/src/lib/valuation/history';
import { valuationWait, type ValuationWait } from '@/src/lib/valuation/queue';
import { getValuationStore, ValuationStoreError, type ValuationStore } from '@/src/lib/valuation/store';
import type { ValuationView } from '@/src/lib/valuation/types';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'private, no-store' };
const failure = (code: string, message: string, status: number, headers = {}) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { ...HEADERS, ...headers } });
const answer = (data: ValuationView) => NextResponse.json({ data: hideDataSources(data) }, { headers: HEADERS });

/** Left out when the queue cannot be read: the card then says it is waiting, without a time. */
async function waitOf(store: ValuationStore, symbol: string, redoing: boolean): Promise<{ wait?: ValuationWait }> {
  try {
    return { wait: valuationWait(await store.queue(symbol), Date.now(), redoing) };
  } catch (error) {
    console.error('[valuation] queue read failed', { symbol, message: error instanceof Error ? error.message : String(error) });
    return {};
  }
}

/** Reads one stored row. A stock never valued is queued for the job; nothing is fetched here. */
async function getHandler(request: Request, context: { params: Promise<{ symbol: string }> }) {
  const parsed = symbolSchema.safeParse((await context.params).symbol);
  if (!parsed.success) return failure('invalid-request', 'Malformed symbol', 400);
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const identity = forwardedFor && /^[0-9a-f:.]{3,64}$/i.test(forwardedFor) ? forwardedFor : 'anonymous';
  const rate = checkAnalyticsRateLimit(`valuation:${identity}`, 30);
  if (!rate.allowed) return failure('rate-limited', 'ระบบจำกัดคำขอชั่วคราว กรุณาลองใหม่ภายหลัง', 429, { 'Retry-After': String(rate.retryAfterSeconds) });

  const store = getValuationStore();
  const symbol = tickerKey(parsed.data);
  try {
    if (!store) throw new Error('Valuation store is not configured');
    const row = await store.view(symbol);
    if (row?.result) {
      const history = row.result.status === 'available' ? historyOf(symbol, row.result.splitSinceHistory, row.result.recent) : null;
      return answer({ result: row.result, computedAt: row.computedAt, history, ...(row.result.status === 'unavailable' && row.result.reason === 'pending' ? await waitOf(store, symbol, true) : {}) });
    }
    const queued = row ? 'queued' : await store.request(symbol);
    if (queued !== 'queued') return answer({ result: null, reason: queued === 'fund' ? 'fund' : 'no-statements' });
    return answer({ result: null, reason: 'pending', ...await waitOf(store, symbol, false) });
  } catch (error) {
    console.error('[valuation] read failed', {
      symbol, missingSchema: error instanceof ValuationStoreError && error.missingSchema, message: error instanceof Error ? error.message : String(error),
    });
    return failure('upstream-unavailable', 'Valuation is unavailable', 503);
  }
}

export const GET = watchRoute('valuation-read', getHandler);
