import 'server-only';
import { serverEnv } from '@/src/config/env/server';

/** The regulator answers 404 for a company that files no structured accounts. */
export class SecNotFoundError extends Error {}
/** No contact header is configured, and the regulator refuses anonymous clients. */
export class SecNotConfiguredError extends Error {}

/**
 * The published ceiling is ten requests a second for one address. Several server
 * instances can share an address, so each keeps to four.
 */
const MIN_GAP_MS = 250;
const TIMEOUT_MS = 15_000;

let nextSlot = 0;

/** Spaces every call in this process, whichever feature makes it. */
export const secFetch: typeof fetch = async (input, init) => {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
  return fetch(input, init);
};

export async function secJson(url: string, fetcher: typeof fetch = secFetch): Promise<unknown> {
  const userAgent = serverEnv.SEC_USER_AGENT;
  if (!userAgent) throw new SecNotConfiguredError('SEC_USER_AGENT is not set');
  const response = await fetcher(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    // Bodies run to several megabytes; the parsed result is what gets cached.
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) throw new SecNotFoundError(url);
  if (!response.ok) throw new Error(`SEC responded ${response.status}`);
  return response.json();
}
