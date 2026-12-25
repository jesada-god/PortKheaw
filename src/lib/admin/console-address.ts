import { ADMIN_CONSOLE_PATH, isAdminConsolePath } from '@/src/lib/auth/paths';

/**
 * Where the operator console is served from.
 *
 * The pages live in `app/admin`, but the address bar shows
 * `/admin-<24 hex characters>`. Middleware rewrites that address to the pages and
 * answers the plain `/admin` with a 404 for everybody except a signed-in
 * operator, whom it forwards. Links in the code therefore keep saying `/admin`,
 * and nothing sent to an ordinary reader contains the real address.
 *
 * The characters are derived, not written down, because this repository is
 * public. They come one way from a key the server already holds, so there is
 * nothing extra to configure; rotating that key moves the console, and every
 * link follows it. With no key (local development) the console stays at `/admin`.
 *
 * This hides the door and does not lock it. The role check, the second factor
 * and the database's own rules are the lock, and none of them reads this module.
 *
 * The address must keep starting with `/admin`: the platform firewall challenges
 * requests by that prefix.
 */
const LABEL = 'portkheaw:admin-console-address:v1';

let cached: { key: string; base: string } | null = null;

export async function consoleBasePath(
  key: string | undefined = process.env.SUPABASE_SERVICE_ROLE_KEY,
): Promise<string> {
  const secret = key?.trim();
  if (!secret) return ADMIN_CONSOLE_PATH;
  if (cached?.key === secret) return cached.base;
  const encoder = new TextEncoder();
  const signingKey = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', signingKey, encoder.encode(LABEL)));
  const code = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('');
  cached = { key: secret, base: `${ADMIN_CONSOLE_PATH}-${code}` };
  return cached.base;
}

/** The route behind a requested path. Anything but the real address is unchanged. */
export function toConsoleRoute(pathname: string, base: string): string {
  return pathname === base || pathname.startsWith(`${base}/`)
    ? `${ADMIN_CONSOLE_PATH}${pathname.slice(base.length)}`
    : pathname;
}

/** The address a console route is served from. */
export function toConsoleAddress(route: string, base: string): string {
  return isAdminConsolePath(route) ? `${base}${route.slice(ADMIN_CONSOLE_PATH.length)}` : route;
}
