import { watchRoute } from '@/src/lib/ops/watch-route';
import { NextResponse } from 'next/server';
import { SecNotConfiguredError } from '@/src/lib/financials/sec-client';
import { loadCompanyFinancials } from '@/src/lib/financials/service';
import { guardAuthenticatedMarketRoute } from '@/src/lib/market-data/api-access';
import { hideDataSources } from '@/src/lib/market-data/public-source';
import { symbolSchema } from '@/src/lib/market-data/validation';

export const dynamic = 'force-dynamic';

const failure = (code: string, message: string, status: number) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function getHandler(request: Request, context: { params: Promise<{ symbol: string }> }) {
  const access = await guardAuthenticatedMarketRoute(request, 'company-financials');
  if (access.refusal) return access.refusal;
  const parsed = symbolSchema.safeParse((await context.params).symbol);
  if (!parsed.success) return failure('invalid-request', 'Malformed symbol', 400);
  try {
    const result = await loadCompanyFinancials(parsed.data);
    return NextResponse.json({ data: hideDataSources(result) }, {
      headers: { 'Cache-Control': 'private, max-age=300, stale-while-revalidate=3600', Vary: 'Cookie' },
    });
  } catch (error) {
    // The configuration mistake is ours to fix, so it is named in the log.
    console.error('[financials] load failed', {
      symbol: parsed.data,
      configured: !(error instanceof SecNotConfiguredError),
      message: error instanceof Error ? error.message : String(error),
    });
    return failure('upstream-unavailable', 'Company accounts are unavailable', 503);
  }
}

export const GET = watchRoute('financials', getHandler);
