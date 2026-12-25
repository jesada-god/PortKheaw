import 'server-only';
import { resolvePublicMarketWsUrl } from '@/src/lib/market-data/realtime/config';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';

const POLICY = { freshMs: 60_000, staleMs: 0, errorMs: 15_000 };
const TIMEOUT_MS = 800;
const cache = new SharedRequestCache(1);
// Written out one by one so the build inlines the same address the browser gets.
const PUBLIC_ENV = {
  NEXT_PUBLIC_MARKET_WS_URL: process.env.NEXT_PUBLIC_MARKET_WS_URL,
  NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
  NODE_ENV: process.env.NODE_ENV,
};

/**
 * Whether the browser should open the live price socket.
 *
 * A browser cannot learn that the gateway is gone without a failed handshake, so
 * the server asks its health path once a minute for everyone. Only a 404 counts
 * as gone: it is what the host answers when nothing is deployed there. A 502 or
 * 503 is also how a sleeping or restarting gateway answers the request that wakes
 * it, so like a slow check it leaves the socket allowed; the socket retries, and
 * its own REST fallback covers the page meanwhile.
 */
export async function liveGatewayAvailable(
  { fetcher = fetch, env = PUBLIC_ENV, shared = cache }: {
    fetcher?: typeof fetch;
    env?: Record<string, string | undefined>;
    shared?: SharedRequestCache;
  } = {},
): Promise<boolean> {
  const wsUrl = resolvePublicMarketWsUrl(env);
  if (!wsUrl) return false;
  const health = new URL('/healthz', wsUrl.replace(/^ws/i, 'http'));
  try {
    const { value } = await shared.resolve('gateway', async () => {
      const response = await fetcher(health, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
      void response.body?.cancel().catch(() => {});
      if (!response.ok) console.warn('[market-ws] gateway refused its health check', response.status);
      return response.status !== 404;
    }, POLICY);
    return value;
  } catch {
    return true;
  }
}
