import type { NextRequest } from 'next/server';
import { checkMarketDataRateLimit } from '@/src/lib/market-data/api-rate-limit';
import { recordOpsEvent } from '@/src/lib/ops/record';
import { buildErrorReport, CLIENT_ERROR_MAX_BYTES, writeErrorReport } from '@/src/lib/observability/error-report';

/*
 * POST /api/client-errors — a crash in someone's browser, written to the
 * server log so it is seen without the reader having to report it.
 *
 * Open to signed-out visitors (a broken sign-in page is exactly the one worth
 * hearing about), so it is defended instead of gated: same-origin only, a
 * small body, a per-client rate limit, and a payload rebuilt field by field by
 * `buildErrorReport` — nothing the client sends is logged as sent.
 */
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<Response> {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
  if (!checkMarketDataRateLimit(request, 'client-errors', { limit: 20, windowMs: 60_000 }).allowed) {
    return new Response(null, { status: 429 });
  }
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > CLIENT_ERROR_MAX_BYTES) return new Response(null, { status: 413 });
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > CLIENT_ERROR_MAX_BYTES) return new Response(null, { status: 413 });
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!body || typeof body !== 'object') return new Response(null, { status: 400 });
  writeErrorReport(buildErrorReport({
    event: body.kind === 'uncaught' ? 'client_uncaught_error' : 'client_render_error',
    message: body.message,
    path: body.path,
    digest: body.digest,
    stack: body.stack,
  }));
  // Counted only. What the browser wrote stays in the log line above.
  recordOpsEvent({ service: 'web', stage: 'browser', status: 'failed', code: body.kind === 'uncaught' ? 'uncaught' : 'render' });
  return new Response(null, { status: 204 });
}
