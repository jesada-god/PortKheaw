import 'server-only';
import { READER_ERRORS } from '@/src/lib/ops/provider-events';
import { recordOpsEvent } from '@/src/lib/ops/record';
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { MARKET_DATA_PROVIDER_ID } from './index';
import { hideDataSources } from './public-source';
import { fromZodError, MarketDataError } from './errors';
import type {
  CompanyProfile,
  HistoricalPrices,
  HistoricalUnavailableData,
  MarketDataEnvelope,
  ProviderResult,
} from './types';
import type { CompanyProfileResult } from './profile-service';

const unavailableFreshness = {
  status: 'unavailable' as const,
  asOf: null,
  maxAgeSeconds: null,
};


/**
 * Whether an answer may be kept by a cache this product does not control.
 *
 * ===========================================================================
 * WHY THIS IS OPT-IN
 * ===========================================================================
 * Every helper in this file used to answer `public, s-maxage=...` whenever the
 * payload carried a freshness window — which is to say, by default. That was
 * right for the handful of endpoints whose body is the same for everybody, and
 * silently wrong for every other kind: a response shaped by a reader's plan, or
 * one that only exists because they hold a session, must never sit in a shared
 * cache where the next caller can be handed it.
 *
 * It survived because the routes that shape by plan each remembered to call
 * `withEntitledCacheHeaders` afterwards and overwrite the header. That is a
 * rule enforced by everyone remembering it, and the split in
 * `api-access.ts` has just added authenticated routes that have no such habit —
 * `/api/market/industry/{slug}/chart` was answering `public, s-maxage=60`
 * behind a session check the day it got one.
 *
 * So the default is now the safe one. A route that genuinely serves identical
 * bytes to an anonymous internet says so, in one word, at its call site.
 *
 * `Vary: Cookie` goes on the private answers rather than the public ones: it is
 * the declaration that the session is an input, and it is what stops a cache
 * that ignores `private` from keying two different readers together.
 */
function applyFreshnessCacheHeaders(
  response: NextResponse,
  freshness: { maxAgeSeconds: number | null; staleWhileRevalidateSeconds?: number },
  sharedCache: boolean,
): void {
  if (freshness.maxAgeSeconds === null) return;
  const staleWhileRevalidate = freshness.staleWhileRevalidateSeconds
    ?? freshness.maxAgeSeconds * 2;
  if (sharedCache) {
    response.headers.set(
      'Cache-Control',
      `public, s-maxage=${freshness.maxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidate}`,
    );
    return;
  }
  response.headers.set(
    'Cache-Control',
    `private, max-age=${freshness.maxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidate}`,
  );
  const vary = response.headers.get('Vary');
  response.headers.set('Vary', vary && !vary.includes('Cookie') ? `${vary}, Cookie` : 'Cookie');
}

/**
 * Declared by a route that serves the same bytes to everybody, signed in or
 * not. The only members are the endpoints the public pages — `/stock/{symbol}`
 * and `/search` — depend on; see `api-access.ts` for the rule that decides it.
 */
export interface MarketResponseOptions {
  sharedCache?: boolean;
  /** Named by a route that nothing else watches, so its successes are counted as well as its failures. */
  route?: string;
}

/** What the reader was finally given. A mistyped symbol is an answer, not a fault. */
function recordRouteFailure(code: string): void {
  recordOpsEvent({ service: 'web', stage: 'market-api', status: READER_ERRORS.has(code) ? 'skipped' : 'failed', code });
}

const stageOfRoute = (route: string) => route.replace(/^\/api\//, '').replace(/\/?\[[^\]]*\]/g, '');

function recordRouteSuccess(route: string, startedAt: number): void {
  recordOpsEvent({ service: 'web', stage: stageOfRoute(route), status: 'ok', ms: Date.now() - startedAt });
}

export async function marketDataResponse<T>(
  operation: () => Promise<ProviderResult<T>>,
  options: MarketResponseOptions = {},
): Promise<NextResponse<MarketDataEnvelope<T>>> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    const response = NextResponse.json(hideDataSources({
      data: result.data,
      meta: {
        provider: result.provider ?? MARKET_DATA_PROVIDER_ID,
        timestamp: new Date().toISOString(),
        freshness: result.freshness,
      },
    }));
    applyFreshnessCacheHeaders(response, result.freshness, options.sharedCache === true);
    if (options.route) recordRouteSuccess(options.route, startedAt);
    return response;
  } catch (cause) {
    const error = cause instanceof ZodError
      ? fromZodError(cause)
      : cause instanceof MarketDataError
        ? cause
        : new MarketDataError('internal-error', 'Unexpected market data error');
    // Sanitized structured log: identifies the classified error source and HTTP
    // status without ever emitting the API key, upstream URL or raw provider text.
    recordRouteFailure(error.code);
    console.warn(JSON.stringify({
      event: 'market_data_error',
      source: 'market-data-gateway',
      code: error.code,
      status: error.status,
      retryable: error.retryable,
      ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    }));
    const response = NextResponse.json(hideDataSources({
      data: null,
      error: error.toApiError(),
      meta: {
        provider: MARKET_DATA_PROVIDER_ID,
        timestamp: new Date().toISOString(),
        freshness: unavailableFreshness,
      },
    }), { status: error.status });
    response.headers.set('Cache-Control', 'no-store');
    if (error.retryAfterSeconds) {
      response.headers.set('Retry-After', String(error.retryAfterSeconds));
    }
    return response;
  }
}

export async function observedMarketDataResponse<T>(
  request: Pick<NextRequest, 'headers'>,
  context: { route: string; symbol: string | null } & MarketResponseOptions,
  operation: () => Promise<ProviderResult<T>>,
): Promise<NextResponse<MarketDataEnvelope<T>>> {
  const startedAt = Date.now();
  const suppliedRequestId = request.headers.get('x-request-id');
  const requestId = suppliedRequestId && /^[A-Za-z0-9._-]{1,80}$/.test(suppliedRequestId)
    ? suppliedRequestId
    : crypto.randomUUID();
  const resolution: { value: ProviderResult<T> | null } = { value: null };
  const response = await marketDataResponse(async () => {
    resolution.value = await operation();
    return resolution.value;
  }, { sharedCache: context.sharedCache });
  const result = resolution.value;
  const freshnessStatus = result?.freshness.status;
  const cacheStatus = freshnessStatus === 'cached' || freshnessStatus === 'stale'
    ? freshnessStatus
    : result ? 'provider-or-fresh-cache' : 'none';
  // A failure was recorded where it was caught, with its real code.
  if (response.ok) recordRouteSuccess(context.route, startedAt);
  console.info(JSON.stringify({
    event: 'market_data_request', requestId, route: context.route,
    symbol: context.symbol, provider: result?.provider ?? null,
    durationMs: Date.now() - startedAt, cacheStatus,
    resultStatus: response.ok ? 'success' : 'error',
    errorCode: response.ok ? null : `http-${response.status}`,
  }));
  response.headers.set('X-Request-Id', requestId);
  response.headers.set('X-Market-Data-Cache-Status', cacheStatus);
  return response;
}

export async function companyProfileMarketDataResponse(
  operation: () => Promise<CompanyProfileResult>,
  options: MarketResponseOptions = {},
): Promise<NextResponse> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    const response = NextResponse.json(hideDataSources({
      data: result.data satisfies CompanyProfile,
      status: result.profileStatus,
      providerUsed: result.providerUsed,
      fallbackUsed: result.fallbackUsed,
      cachedAt: result.cachedAt,
      retryAfterSeconds: result.retryAfterSeconds,
      reasonCode: result.reasonCode,
      meta: {
        provider: result.providerUsed,
        timestamp: new Date().toISOString(),
        freshness: result.freshness,
      },
    }));
    applyFreshnessCacheHeaders(response, result.freshness, options.sharedCache === true);
    if (result.retryAfterSeconds > 0) {
      response.headers.set('Retry-After', String(result.retryAfterSeconds));
    }
    recordRouteSuccess('/api/market/profile', startedAt);
    return response;
  } catch (cause) {
    const error = cause instanceof ZodError
      ? fromZodError(cause)
      : cause instanceof MarketDataError
        ? cause
        : new MarketDataError(
          'internal-error',
          'Unexpected company profile error',
        );
    recordRouteFailure(error.code);
    const preservesOwnStatus = new Set([
      'invalid-request',
      'invalid-symbol',
      'not-found',
    ]).has(error.code);
    const status = error.code === 'rate-limited'
      ? 429
      : preservesOwnStatus ? error.status : 503;
    const retryAfterSeconds = error.retryAfterSeconds ?? 0;
    const response = NextResponse.json(hideDataSources({
      data: null,
      status: 'unavailable',
      providerUsed: null,
      fallbackUsed: Boolean(error.context?.fallbackReason),
      cachedAt: null,
      retryAfterSeconds,
      reasonCode: error.context?.reason ?? error.code,
      error: error.toApiError(),
      meta: {
        provider: null,
        timestamp: new Date().toISOString(),
        freshness: unavailableFreshness,
      },
    }), { status });
    response.headers.set('Cache-Control', 'no-store');
    if (retryAfterSeconds > 0) {
      response.headers.set('Retry-After', String(retryAfterSeconds));
    }
    return response;
  }
}

export async function historicalMarketDataResponse(
  operation: () => Promise<ProviderResult<HistoricalPrices>>,
  options: MarketResponseOptions = {},
): Promise<NextResponse<MarketDataEnvelope<HistoricalPrices | HistoricalUnavailableData>>> {
  const startedAt = Date.now();
  try {
    const result = await operation();
    const response = NextResponse.json(hideDataSources({
      data: result.data,
      meta: {
        provider: result.provider ?? MARKET_DATA_PROVIDER_ID,
        timestamp: new Date().toISOString(),
        freshness: result.freshness,
      },
    }));
    applyFreshnessCacheHeaders(response, result.freshness, options.sharedCache === true);
    recordRouteSuccess('/api/market/history', startedAt);
    return response;
  } catch (cause) {
    const error = cause instanceof ZodError
      ? fromZodError(cause)
      : cause instanceof MarketDataError
        ? cause
        : new MarketDataError('internal-error', 'Unexpected historical market data error');
    recordRouteFailure(error.code);
    const unavailable: HistoricalUnavailableData = {
      status: 'unavailable',
      reason: error.context?.reason ?? error.code,
      primaryReason: error.context?.primaryReason ?? 'PRIMARY_INVALID_RESPONSE',
      fallbackReason: error.context?.fallbackReason ?? 'FALLBACK_NETWORK_ERROR',
      retryable: error.retryable,
      retryAfter: error.retryAfterSeconds ? new Date(Date.now() + error.retryAfterSeconds * 1000).toISOString() : null,
      retryAfterSeconds: error.retryAfterSeconds ?? 0,
      lastAvailableAt: error.context?.lastAvailableAt ?? null,
    };
    const response = NextResponse.json(hideDataSources({
      data: unavailable,
      error: error.toApiError(),
      meta: { provider: null, timestamp: new Date().toISOString(), freshness: unavailableFreshness },
    }), { status: error.status });
    response.headers.set('Cache-Control', 'no-store');
    if (error.retryAfterSeconds) response.headers.set('Retry-After', String(error.retryAfterSeconds));
    return response;
  }
}
