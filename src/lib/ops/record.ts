import { AsyncLocalStorage } from 'node:async_hooks';
import { after } from 'next/server';
import { sanitizeText } from '@/src/lib/monitoring/sanitize';
import type { OpsJobId, OpsServiceId, OpsStatus } from './types';

/*
 * One line of what happened, for the operations centre.
 *
 * The rule this file exists to keep: watching must never cost a reader anything.
 * `recordOpsEvent` puts a small object in memory and returns. It awaits nothing,
 * throws nothing and touches no network. The database is written after the
 * response has gone, in batches, with a hard time limit; whatever does not fit is
 * dropped. Every call is counted; only some are also kept as a row.
 */

const BUFFER_LIMIT = 200;
const FLUSH_EVERY_MS = 5_000;
export const WRITE_TIMEOUT_MS = 2_000;
/** Detail rows kept in one batch. Everything beyond them is still counted. */
const OK_ROWS_PER_STAGE = 3;
const SAME_ERROR_ROWS = 5;
/** Nothing is written for this long after finding the tables missing. */
const MISSING_SCHEMA_PAUSE_MS = 10 * 60_000;
/** These are few and each one matters, so every success is kept too. */
const KEEP_EVERY = new Set<OpsServiceId>(['cron', 'gemini', 'news', 'pay']);

/** Numbers only, and only these. There is nowhere to put a name, a key or an address. */
export const OPS_META_KEYS = [
  'fetched', 'raw', 'created', 'changed', 'repeated', 'tokensIn', 'tokensOut', 'remaining',
  'usable', 'universe', 'queued', 'dropped', 'retryAfter',
] as const;
export type OpsMetaKey = typeof OPS_META_KEYS[number];

export interface OpsEventInput {
  service: OpsServiceId;
  /** A fixed word from the call site, never something a reader typed. */
  stage: string;
  status: OpsStatus;
  ms?: number;
  code?: string | null;
  message?: string | null;
  provider?: string | null;
  attempts?: number;
  meta?: Partial<Record<OpsMetaKey, number | null | undefined>>;
}

export interface OpsJobInput {
  job: OpsJobId;
  startedAt: number;
  finishedAt: number;
  status: 'ok' | 'partial' | 'failed';
  code: string | null;
}

export interface OpsBatch {
  p_events: Array<Record<string, unknown>>;
  p_minutes: Array<Record<string, unknown>>;
  p_jobs: Array<Record<string, unknown>>;
}
export type OpsWrite = (batch: OpsBatch, timeoutMs: number) => Promise<'ok' | 'missing' | 'failed'>;

interface Buffered extends OpsEventInput { at: number; trace: string }

const traces = new AsyncLocalStorage<string>();
const newTrace = () => crypto.randomUUID().slice(0, 18);
/** Everything recorded inside `run` shares one trace, so a job reads as one story. */
export const withOpsTrace = <T>(run: () => Promise<T>): Promise<T> => traces.run(newTrace(), run);

let buffer: Buffered[] = [];
let jobs: Array<OpsJobInput & { trace: string }> = [];
let dropped = 0;
let lastFlushAt = 0;
let scheduled = false;
let writing: Promise<void> | null = null;
let pausedUntil = 0;
let write: OpsWrite = async (batch, timeoutMs) => (await import('./sink')).writeOpsBatch(batch, timeoutMs);

/** On unless switched off, and never while the site is being built. */
export function opsEventsEnabled(): boolean {
  const value = process.env.OPS_EVENTS_ENABLED?.trim().toLowerCase();
  return !['false', '0', 'off', 'no'].includes(value ?? '') && process.env.NEXT_PHASE !== 'phase-production-build';
}

const slug = (value: string, max: number) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'other';
const codeOf = (value: string | null | undefined) => value ? value.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) : null;
/** Redacted, then stripped of any address: a provider's message can quote the URL, key and all. */
const messageOf = (value: string | null | undefined) =>
  value ? sanitizeText(value).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]').replace(/\s+/g, ' ').trim().slice(0, 200) || null : null;

export function recordOpsEvent(event: OpsEventInput): void {
  try {
    if (!opsEventsEnabled() || Date.now() < pausedUntil) return;
    if (buffer.length >= BUFFER_LIMIT) { dropped += 1; return; }
    buffer.push({ ...event, at: Date.now(), trace: traces.getStore() ?? newTrace() });
    schedule();
  } catch {
    // Watching a request must never be what breaks it.
  }
}

export function recordOpsJob(run: OpsJobInput): void {
  try {
    if (!opsEventsEnabled() || Date.now() < pausedUntil || jobs.length >= 10) return;
    jobs.push({ ...run, trace: traces.getStore() ?? newTrace() });
  } catch {
    // As above.
  }
}

/** Writes once the response is out. Throws outside a request; the rows then wait for the next one. */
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
      await flushOpsEvents();
    });
  } catch {
    scheduled = false;
  }
}

/** Sends what is waiting. Never throws, and never takes longer than the write limit. */
export async function flushOpsEvents(): Promise<void> {
  if (writing) await writing;
  if (!buffer.length && !jobs.length) return;
  writing = send().finally(() => { writing = null; });
  await writing;
}

async function send(): Promise<void> {
  const events = buffer;
  const runs = jobs;
  const lost = dropped;
  buffer = []; jobs = []; dropped = 0;
  lastFlushAt = Date.now();
  const startedAt = performance.now();
  let outcome: Awaited<ReturnType<OpsWrite>>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    outcome = await Promise.race([
      write(toBatch(events, runs), WRITE_TIMEOUT_MS),
      new Promise<'failed'>((resolve) => { timer = setTimeout(() => resolve('failed'), WRITE_TIMEOUT_MS); }),
    ]);
  } catch {
    outcome = 'failed';
  } finally {
    clearTimeout(timer);
  }
  if (outcome === 'missing') {
    pausedUntil = Date.now() + MISSING_SCHEMA_PAUSE_MS;
    return;
  }
  const ms = performance.now() - startedAt;
  if (outcome === 'failed') console.log(JSON.stringify({ event: 'ops_events_dropped', count: events.length + lost, ms: Math.round(ms) }));
  // How this write went travels with the next batch. It does not cause one.
  if (buffer.length < BUFFER_LIMIT) {
    buffer.push({
      service: 'db', stage: 'write', at: Date.now(), trace: newTrace(), ms,
      status: outcome === 'ok' ? ms > 1_500 ? 'slow' : 'ok' : 'failed',
      code: outcome === 'ok' ? null : ms >= WRITE_TIMEOUT_MS ? 'store_timeout' : 'store_error',
      ...(lost ? { meta: { dropped: lost } } : {}),
    });
  }
}

export function toBatch(events: readonly Buffered[], runs: ReadonlyArray<OpsJobInput & { trace: string }>): OpsBatch {
  const build = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.PORTKHEAW_COMMIT_SHA ?? '').toLowerCase().match(/^[a-f0-9]{7,40}$/)?.[0].slice(0, 12) ?? null;
  const minutes = new Map<string, Record<string, string | number>>();
  const kept = new Map<string, number>();
  const rows: Array<Record<string, unknown>> = [];
  // Newest first, so the rows kept from a busy batch are the latest ones.
  for (const event of [...events].reverse()) {
    const stage = slug(event.stage, 40);
    const ms = event.ms === undefined || !Number.isFinite(event.ms) ? null : Math.min(600_000, Math.max(0, Math.round(event.ms)));
    const minute = new Date(Math.floor(event.at / 60_000) * 60_000).toISOString();
    const key = `${minute}|${event.service}|${stage}`;
    const tally = minutes.get(key) ?? {
      minute, service: event.service, stage, ok: 0, slow: 0, failed: 0, empty: 0, skipped: 0, ms_total: 0, ms_count: 0,
    };
    tally[event.status] = Number(tally[event.status]) + 1;
    if (ms !== null) { tally.ms_total = Number(tally.ms_total) + ms; tally.ms_count = Number(tally.ms_count) + 1; }
    minutes.set(key, tally);

    const code = codeOf(event.code);
    const group = `${event.service}|${stage}|${event.status}|${code}`;
    const seen = kept.get(group) ?? 0;
    const good = event.status === 'ok' || event.status === 'skipped';
    if (good ? !KEEP_EVERY.has(event.service) && seen >= OK_ROWS_PER_STAGE : seen >= SAME_ERROR_ROWS) continue;
    kept.set(group, seen + 1);
    rows.push({
      at: new Date(event.at).toISOString(), service: event.service, stage, status: event.status, ms, code,
      message: messageOf(event.message), provider: event.provider ? slug(event.provider, 40) : null,
      attempts: event.attempts === undefined ? null : Math.min(100, Math.max(0, Math.trunc(event.attempts))),
      trace: event.trace, build,
      meta: Object.fromEntries(OPS_META_KEYS.flatMap((name) => {
        const value = event.meta?.[name];
        return typeof value === 'number' && Number.isFinite(value) ? [[name, value]] : [];
      })),
    });
  }
  return {
    p_events: rows.reverse(),
    p_minutes: [...minutes.values()],
    p_jobs: runs.map((run) => ({
      job: run.job, started_at: new Date(run.startedAt).toISOString(), finished_at: new Date(run.finishedAt).toISOString(),
      status: run.status, code: codeOf(run.code), trace: run.trace,
    })),
  };
}

/** Test seam: replaces the writer and empties everything held. */
export function resetOpsRecorder(writer?: OpsWrite): void {
  buffer = []; jobs = []; dropped = 0; lastFlushAt = 0; scheduled = false; writing = null; pausedUntil = 0;
  if (writer) write = writer;
}
