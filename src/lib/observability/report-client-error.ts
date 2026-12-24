/*
 * The browser half of error reporting: fire-and-forget, never throws, never
 * blocks. `keepalive` lets the report finish even when the page is closing.
 * Each distinct message is sent once per page load, so an error inside a render
 * loop cannot turn into a stream of requests.
 */
const sent = new Set<string>();

export function reportClientError(error: unknown, kind: 'render' | 'uncaught', digest?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const message = error instanceof Error ? error.message : String(error);
    const key = `${kind}:${message}`;
    if (sent.has(key) || sent.size >= 20) return;
    sent.add(key);
    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        kind,
        message: message.slice(0, 500),
        stack: error instanceof Error ? (error.stack ?? '').slice(0, 1_500) : '',
        path: window.location.pathname,
        digest: digest ?? null,
      }),
    }).catch(() => {});
  } catch {
    // Reporting must never be the second error.
  }
}
