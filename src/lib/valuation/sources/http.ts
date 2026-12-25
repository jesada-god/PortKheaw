import 'server-only';

export interface ValuationHttp {
  text: (url: string, headers?: Record<string, string>, limits?: { attempts?: number; timeoutMs?: number }) => Promise<string>;
}

const TIMEOUT_MS = 12_000;

/** GET with three tries unless told otherwise. A refusal other than "too many" or a server fault is final. */
export function createHttp(fetcher: typeof fetch = fetch, pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })): ValuationHttp {
  return {
    async text(url, headers = {}, { attempts = 3, timeoutMs = TIMEOUT_MS } = {}) {
      for (let attempt = 1; ; attempt += 1) {
        let status = 0;
        try {
          const response = await fetcher(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
          if (response.ok) return await response.text();
          status = response.status;
        } catch (error) {
          if (attempt >= attempts) throw error;
        }
        if (status && (attempt >= attempts || (status !== 429 && status < 500))) throw new Error(`${new URL(url).hostname} responded ${status}`);
        await pause(500 * 2 ** attempt);
      }
    },
  };
}
