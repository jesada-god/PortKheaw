import { after, type NextRequest } from 'next/server';
import { LOGO_INDEXING_MS } from '@/src/lib/instruments/logo-files';
import { getLogoFiles } from '@/src/lib/instruments/logo-service';
import { LOGO_INDEXING } from '@/src/lib/instruments/logo-source';
import { parseLogoSymbol } from '@/src/lib/instruments/logo-url';
import { guardBurst } from '@/src/lib/security/request-guard';

/**
 * The one address every logo in the product is loaded from.
 *
 * Public, like the pages that show it: a logo says nothing about who is asking.
 * The provider, its URL and its key stay behind this route.
 */

export const maxDuration = 60;

const THIRTY_DAYS = 30 * 24 * 60 * 60;
const FIVE_MINUTES = 5 * 60;

function noLogo(status: number, cacheControl: string, reason?: string | null): Response {
  return new Response(null, {
    status,
    // A short code, so "why is there no logo" is answerable without the server log.
    headers: { 'cache-control': cacheControl, ...(reason ? { 'x-logo-reason': reason } : {}) },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ symbol: string }> },
) {
  const symbol = parseLogoSymbol((await context.params).symbol);
  if (!symbol) return noLogo(400, 'no-store');

  const refusal = guardBurst(request, { abuseClass: 'api', operation: 'instrument-logo' });
  if (refusal) return refusal;

  const files = getLogoFiles();
  if (!files) return noLogo(404, 'no-store');

  try {
    const logo = await files.resolve(symbol);
    if (logo.status === 'none') {
      if (logo.reason === LOGO_INDEXING && logo.retryAfterMs <= LOGO_INDEXING_MS) {
        // Asked again from here, so the next reader finds it instead of starting it over.
        after(async () => {
          await new Promise((resolve) => { setTimeout(resolve, logo.retryAfterMs + 500); });
          await files.refresh(symbol).catch(() => undefined);
        });
      }
      // Never longer than five minutes, so a logo set by hand shows up promptly.
      const seconds = Math.max(1, Math.min(FIVE_MINUTES, Math.ceil(logo.retryAfterMs / 1_000)));
      return noLogo(404, `public, max-age=${seconds}, s-maxage=${seconds}`, logo.reason);
    }
    if (logo.refreshDue) {
      after(() => files.refresh(symbol).catch((cause) => {
        console.warn(JSON.stringify({
          event: 'instrument_logo_refresh_failed', symbol,
          message: cause instanceof Error ? cause.message : 'unknown',
        }));
      }));
    }
    /*
     * Only a URL naming the version it is served gets the long life. Without
     * one (or with an old one) the same address will mean a different picture
     * after a refresh, so it may only be remembered briefly.
     */
    const versioned = request.nextUrl.searchParams.get('v') === logo.version;
    return new Response(Buffer.from(logo.bytes), {
      headers: {
        'content-type': 'image/webp',
        'x-content-type-options': 'nosniff',
        etag: `"${logo.version}"`,
        'cache-control': versioned
          ? `public, max-age=${THIRTY_DAYS}, immutable`
          : `public, max-age=${FIVE_MINUTES}, s-maxage=${FIVE_MINUTES}`,
      },
    });
  } catch (cause) {
    console.warn(JSON.stringify({
      event: 'instrument_logo_unavailable', symbol,
      message: cause instanceof Error ? cause.message : 'unknown',
    }));
    return noLogo(503, 'no-store');
  }
}
