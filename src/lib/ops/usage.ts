import { after } from 'next/server';
import { opsEventsEnabled } from './record';
import { usageProviderOf } from './usage-catalog';

/*
 * How many requests each outside service gets in a day.
 *
 * Counted where every request leaves the server, `fetch` itself, so nothing can
 * be forgotten and a retry counts as the second request it is. The reader never
 * waits: a count is a number in memory, added to the day's total in the database
 * after the response has gone. A server stopped before that loses what it held.
 *
 * The totals are rows of `news_quota_usage`, the per-day counter that already
 * exists: `use:<service>` for requests and `bad:<service>` for failed ones.
 */

const FLUSH_EVERY_MS = 5_000;
export type UsageWrite = (bucket: string, amount: number) => Promise<boolean>;

let held = new Map<string, number>();
let scheduled = false;
let lastFlushAt = 0;
let write: UsageWrite = async (bucket, amount) => (await import('./usage-sink')).addDailyUsage(bucket, amount);

const add = (bucket: string, amount: number) => { held.set(bucket, (held.get(bucket) ?? 0) + amount); };

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  try {
    after(async () => {
      try {
        const wait = lastFlushAt + FLUSH_EVERY_MS - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      } finally {
        scheduled = false;
      }
      await flushUsage();
    });
  } catch {
    // No request to run after. The counts go with the next one that has.
    scheduled = false;
  }
}

/** Never throws. A count the database refused is kept for the next time. */
export async function flushUsage(): Promise<void> {
  const counts = held;
  held = new Map();
  lastFlushAt = Date.now();
  await Promise.all([...counts].map(async ([bucket, amount]) => {
    if (!await write(bucket, amount).catch(() => false)) add(bucket, amount);
  }));
}

function count(provider: string, bucket: 'use' | 'bad'): void {
  try {
    if (!opsEventsEnabled()) return;
    add(`${bucket}:${provider}`, 1);
    schedule();
  } catch {
    // Counting a request must never be what breaks it.
  }
}

function hostOf(input: Parameters<typeof fetch>[0]): string | null {
  try {
    return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).hostname;
  } catch {
    return null;
  }
}

/** The same `fetch`, with requests to the known services counted. */
export function countingFetch(original: typeof fetch): typeof fetch {
  return Object.assign((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const host = hostOf(input);
    const provider = host && usageProviderOf(host);
    const answer = original(input, init);
    if (!provider) return answer;
    count(provider, 'use');
    // "Not found" is an answer. Everything else that is not a success is a request wasted.
    answer.then(
      (response) => { if (!response.ok && response.status !== 304 && response.status !== 404) count(provider, 'bad'); },
      () => count(provider, 'bad'),
    );
    return answer;
  }, original);
}

const INSTALLED = Symbol.for('portkheaw.usage-counter');

/**
 * Once a server, at boot. That is before Next.js puts its own cache around
 * `fetch`, so an answer served from that cache is not counted as a request.
 */
export function installUsageCounter(): void {
  const scope = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (scope[INSTALLED]) return;
  scope[INSTALLED] = true;
  globalThis.fetch = countingFetch(globalThis.fetch);
}

/** Test seam: replaces the writer and forgets everything held. */
export function resetUsageCounter(writer?: UsageWrite): void {
  held = new Map(); scheduled = false; lastFlushAt = 0;
  if (writer) write = writer;
}

