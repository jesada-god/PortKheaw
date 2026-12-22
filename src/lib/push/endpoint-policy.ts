/**
 * Which push endpoints the server is willing to POST to.
 *
 * A Web Push endpoint is a URL the *browser* hands us, and the server later
 * sends an HTTPS request to it. Accepting any URL turns the push worker into a
 * request forwarder pointed wherever a signed-in caller likes (SSRF). Every
 * browser push service lives on a small, known set of hosts, so the endpoint is
 * checked against that set before it is stored and again before every send —
 * the second check covers rows written before this rule existed.
 *
 * The same rule is enforced in the database by
 * `public.is_allowed_push_endpoint` (202611260001), so a direct table write
 * cannot bypass it either. Keep the two lists identical.
 */

const EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

const SUFFIX_HOSTS = [
  '.notify.windows.com',
  '.push.apple.com',
] as const;

export function isAllowedPushEndpoint(value: string | null | undefined): boolean {
  if (!value || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;
  const host = url.hostname.toLowerCase();
  if (EXACT_HOSTS.has(host)) return true;
  return SUFFIX_HOSTS.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}
