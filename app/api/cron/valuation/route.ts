import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/src/config/env/server';
import { SecNotConfiguredError, SecNotFoundError, secJson } from '@/src/lib/financials/sec-client';
import { lastCompletedSessionDate } from '@/src/lib/market-data/market-session';
import { loadShareSplits } from '@/src/lib/market-data/providers/yahoo/splits';
import { observeJob } from '@/src/lib/ops/job';
import { runValuationJob } from '@/src/lib/valuation/job';
import { loadMonthlyCloses, PRICE_DELAY_MS } from '@/src/lib/valuation/sources/bars';
import { createHttp } from '@/src/lib/valuation/sources/http';
import { loadMarketFigures, loadNextYearEps } from '@/src/lib/valuation/sources/market-figures';
import { loadMarketYields } from '@/src/lib/valuation/sources/market-yield';
import { askProfiles, createProfileCall } from '@/src/lib/valuation/sources/profile-model';
import { loadTreasuryYields } from '@/src/lib/valuation/sources/treasury';
import { getValuationStore, ValuationStoreError } from '@/src/lib/valuation/store';
import { CALIBRATION, VALUATION_UNIVERSE } from '@/src/lib/valuation/universe';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * THE FAIR-VALUE TICK: the only caller of the accounts, yields and price history
 * behind มูลค่าเหมาะสม. Scheduled from Supabase pg_cron by `start_valuation_cron()`
 * in `202612250002_fair_value_cron.sql`, never from `vercel.json`.
 */
function authorized(request: NextRequest): boolean {
  const expected = serverEnv.CRON_SECRET;
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected); const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A missing page or header will not improve by asking again; anything else may. */
async function sec(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await secJson(url);
    } catch (error) {
      if (attempt === 3 || error instanceof SecNotFoundError || error instanceof SecNotConfiguredError) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
    }
  }
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return observeJob('valuation', async (outcome) => {
    const store = getValuationStore();
    const keyId = serverEnv.ALPACA_API_KEY_ID;
    const secretKey = serverEnv.ALPACA_API_SECRET_KEY;
    // A day counts as finished once its closing trade may be read.
    const session = lastCompletedSessionDate(new Date(Date.now() - PRICE_DELAY_MS - 5 * 60_000));
    if (!store || !keyId || !secretKey || !serverEnv.SEC_USER_AGENT || !session) {
      console.warn(JSON.stringify({
        event: 'valuation_not_configured', database: Boolean(store), prices: Boolean(keyId && secretKey), accounts: Boolean(serverEnv.SEC_USER_AGENT), session,
      }));
      return NextResponse.json({ error: 'Valuation is not configured' }, { status: 503 });
    }
    const http = createHttp();
    const sortCall = serverEnv.GEMINI_API_KEY ? createProfileCall(serverEnv.GEMINI_API_KEY, serverEnv.GEMINI_MODEL) : null;
    try {
      const report = await runValuationJob({
        store, session, calibration: CALIBRATION, universe: VALUATION_UNIVERSE,
        universeVersion: createHash('sha256').update(JSON.stringify(VALUATION_UNIVERSE)).digest('hex').slice(0, 16),
        sources: {
          sec, splits: (symbol) => loadShareSplits(symbol), yields: () => loadTreasuryYields(http, loadMarketYields),
          ...(sortCall ? { profiles: (companies) => askProfiles(companies, sortCall) } : {}),
          outlook: (symbols) => loadNextYearEps(symbols),
          figures: (symbol) => loadMarketFigures(symbol),
          closes: (symbols, day, from) => loadMonthlyCloses(symbols, { http, keyId, secretKey, session: day, from }),
        },
      });
      if ('pricesMissing' in report && report.pricesMissing) outcome({ status: 'partial', code: 'prices_missing' });
      console.info(JSON.stringify({ event: 'valuation_run', ...report }));
      return NextResponse.json({ data: report });
    } catch (error) {
      // Whatever was stored before stays, with its own date.
      console.error(JSON.stringify({
        event: 'valuation_run_failed', session, missingSchema: error instanceof ValuationStoreError && error.missingSchema,
        reason: error instanceof Error ? error.message : String(error),
      }));
      return NextResponse.json({ error: 'Valuation run failed' }, { status: 503 });
    }
  });
}
