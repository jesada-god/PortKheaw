import type { NextRequest } from 'next/server';
import { checkMarketDataRateLimit } from '@/src/lib/market-data/api-rate-limit';
import { recordOpsEvent } from '@/src/lib/ops/record';

/**
 * POST /api/page-speed — how long one page took to show its main part, from
 * about one page load in four.
 *
 * The body is that number. Not which page, and not whose: there is nowhere here
 * to put either.
 */
export const dynamic = 'force-dynamic';

/** Past four seconds is what browsers themselves call poor. */
const SLOW_MS = 4_000;

export async function POST(request: NextRequest): Promise<Response> {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
  if (!checkMarketDataRateLimit(request, 'page-speed', { limit: 20, windowMs: 60_000 }).allowed) return new Response(null, { status: 429 });
  if (Number(request.headers.get('content-length') ?? '0') > 16) return new Response(null, { status: 413 });
  const text = await request.text().catch(() => '');
  if (!/^\d{1,5}$/.test(text)) return new Response(null, { status: 400 });
  const ms = Number(text);
  recordOpsEvent({ service: 'web', stage: 'page-load', status: ms > SLOW_MS ? 'slow' : 'ok', ms });
  return new Response(null, { status: 204 });
}
