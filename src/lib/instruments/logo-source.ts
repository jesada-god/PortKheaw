/**
 * Where a logo is fetched from when we do not hold one: the Logo.dev API.
 *
 * The API and not their CDN, on purpose. Every Logo.dev plan may store what the
 * API returns, while copying from `img.logo.dev` with a server is outside their
 * fair use (docs: /platform/self-hosting, /platform/fair-use). A lookup costs
 * two API credits; running out answers 402 and is never billed as overage.
 *
 * The secret key is read on the server, sent only to the API, and never logged.
 */

import { MAX_LOGO_BYTES } from './logo-image';

const LOOKUP_URL = 'https://api.logo.dev/v2/brands/logo';
const DOWNLOAD_ORIGIN = 'https://img.logo.dev';
/**
 * Companies whose ticker brings no logo, looked up by a website instead.
 * XOM uses its Exxon brand: the exxonmobil.com logo is too wide to read in a circle.
 * RKLB never got past "still indexing"; the company moved from rocketlabusa.com.
 */
const DOMAINS = new Map([['XOM', 'exxon.com'], ['RKLB', 'rocketlabcorp.com']]);
export const logoDomain = (symbol: string): string | null => DOMAINS.get(symbol) ?? null;
/** The provider is drawing this company for the first time, usually within a minute. */
export const LOGO_INDEXING = 'lookup-http-202';
export const LOGO_NO_CREDITS = 'lookup-http-402';
/** Generous: a company the provider has not drawn before can take several seconds. */
const REQUEST_TIMEOUT_MS = 11_000;

export type LogoFetchResult =
  | { status: 'found'; bytes: Uint8Array; etag: string | null }
  /** Still the picture we were told we already hold; nothing was downloaded. */
  | { status: 'unchanged' }
  /** The source answered, and has no usable picture for this symbol. */
  | { status: 'missing' }
  /** Nobody could say: timeout, 429, 5xx, still indexing, no credits, a bad key. */
  | { status: 'unavailable'; reason: string };

export type LogoSource = (symbol: string, heldEtag: string | null) => Promise<LogoFetchResult>;

async function readBounded(response: Response): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_LOGO_BYTES) return null;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > MAX_LOGO_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
}

/** The signed address of the picture, and only if it is on Logo.dev's own host. */
function downloadUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.origin !== DOWNLOAD_ORIGIN) return null;
  url.searchParams.set('format', 'png');
  url.searchParams.set('size', '256');
  // Drawn for a light background, which is what every logo sits on.
  url.searchParams.set('theme', 'light');
  return url;
}

export function createLogoSource(
  secretKey: string | undefined,
  request: typeof fetch = fetch,
): LogoSource | null {
  if (!secretKey) return null;
  return async (symbol, heldEtag) => {
    let step = 'lookup';
    const domain = logoDomain(symbol);
    const wanted = domain ? `domain=${domain}` : `ticker=${encodeURIComponent(symbol)}`;
    try {
      const lookup = await request(`${LOOKUP_URL}?${wanted}`, {
        headers: { accept: 'application/json', authorization: `Bearer ${secretKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: 'no-store',
        redirect: 'error',
      });
      // 400 is a ticker the API cannot read, which asking again will not change.
      if (lookup.status === 404 || lookup.status === 400) return { status: 'missing' };
      if (lookup.status !== 200) {
        return { status: 'unavailable', reason: `lookup-http-${lookup.status}` };
      }
      const { data } = await lookup.json() as { data?: { url?: unknown; etag?: unknown } };
      const etag = typeof data?.etag === 'string' ? data.etag : null;
      if (etag && etag === heldEtag) return { status: 'unchanged' };
      const url = downloadUrl(data?.url);
      if (!url) return { status: 'unavailable', reason: 'lookup-invalid' };

      step = 'download';
      // The signature in the URL is the credential; the key is not sent here.
      const file = await request(url, {
        headers: { accept: 'image/png' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: 'no-store',
        redirect: 'error',
      });
      if (!file.ok) return { status: 'unavailable', reason: `download-http-${file.status}` };
      const bytes = await readBounded(file);
      return bytes ? { status: 'found', bytes, etag } : { status: 'missing' };
    } catch (cause) {
      const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
      return { status: 'unavailable', reason: `${step}-${timedOut ? 'timeout' : 'network'}` };
    }
  };
}
