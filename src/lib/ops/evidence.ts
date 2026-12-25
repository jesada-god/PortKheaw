import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { newsIngestEnabled } from '@/src/config/features';
import { serverEnv } from '@/src/config/env/server';
import { billingConfigResult } from '@/src/lib/billing/billing-server';
import { createAdminClient } from '@/src/lib/supabase/admin';
import type { OpsEvidence } from './types';
import { USAGE_DAYS, usageRows } from './usage-view';

/*
 * What the product's own tables say about the services, needing no event store.
 *
 * Read with the service key because most of these tables admit nobody else, so
 * every caller must have settled who is asking first. Only counts, states and
 * times come back: no account, mailbox, amount or provider identifier.
 */

const TIMEOUT_MS = 2_500;
const DAY_MS = 86_400_000;
const time = (value: unknown) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

const UNREACHABLE = (ms: number | null): OpsEvidence => ({ db: { ok: false, ms }, alertRuns: null, pay: null, news: null, gemini: null, usage: null });

/** A part that throws is `null`, so one missing table never hides the others. */
async function part<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

interface Answer { data: unknown; error: { code?: string; message?: string } | null; count?: number | null }
async function rows(query: PromiseLike<Answer>): Promise<Array<Record<string, unknown>>> {
  const { data, error } = await query;
  if (error) throw new Error(error.code ?? 'read_failed');
  return (data ?? []) as Array<Record<string, unknown>>;
}
async function count(query: PromiseLike<Answer>): Promise<number> {
  const answer = await query;
  if (answer.error || typeof answer.count !== 'number') throw new Error('count_failed');
  return answer.count;
}

function billingEnabled(): boolean {
  try { return billingConfigResult().enabled; } catch { return false; }
}

export async function readOpsEvidence(options: {
  client?: SupabaseClient | null; now?: number;
} = {}): Promise<OpsEvidence> {
  // The news tables are not in the generated types; the columns are pinned by tests on the real SQL.
  const client = options.client === undefined ? createAdminClient() as unknown as SupabaseClient | null : options.client;
  const now = options.now ?? Date.now();
  if (!client) return UNREACHABLE(null);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const head = { count: 'exact' as const, head: true };
  const quotaDay = new Date(now).toISOString().slice(0, 10);
  const nowIso = new Date(now).toISOString();

  const startedAt = performance.now();
  let answered = true;
  let ms: number | null = null;
  const probe = client.from('alert_evaluation_runs').select('status, started_at, completed_at')
    .order('started_at', { ascending: false }).limit(5).abortSignal(signal)
    .then((result) => {
      ms = performance.now() - startedAt;
      // A database that refuses a query has still answered; no code means nothing did.
      answered = !result.error || Boolean(result.error.code && result.error.code !== '57P03');
      return result;
    }, (cause: unknown) => { answered = false; throw cause; });

  const [alertRuns, pay, news, gemini, usage] = await Promise.all([
    part(async () => (await rows(probe)).map((row) => ({
      status: row.status as 'running' | 'completed' | 'partial' | 'failed',
      startedAt: time(row.started_at) ?? 0, completedAt: time(row.completed_at),
    }))),
    part(async () => {
      const [last, retrying, deadLetters] = await Promise.all([
        rows(client.from('billing_webhook_events').select('status, received_at').order('received_at', { ascending: false }).limit(1).abortSignal(signal)),
        count(client.from('billing_webhook_retries').select('id', head).eq('status', 'retrying').abortSignal(signal)),
        count(client.from('billing_webhook_retries').select('id', head).eq('status', 'dead_letter').abortSignal(signal)),
      ]);
      return { enabled: billingEnabled(), lastAt: time(last[0]?.received_at), lastFailed: last[0]?.status === 'failed', retrying, deadLetters };
    }),
    part(async () => {
      const articles = () => client.from('news_articles');
      const latest = (column: string) => rows(articles().select(column).not(column, 'is', null)
        .order(column, { ascending: false }).limit(1).abortSignal(signal)).then((found) => time(found[0]?.[column]));
      const [state, lastStoryAt, lastSummaryAt, due, pending, processing, failed, doneToday] = await Promise.all([
        rows(client.from('news_ingest_state').select('last_success_at').order('last_success_at', { ascending: false }).limit(1).abortSignal(signal)),
        latest('created_at'),
        latest('summarized_at'),
        count(articles().select('id', head).eq('status', 'pending').or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`).abortSignal(signal)),
        count(articles().select('id', head).eq('status', 'pending').abortSignal(signal)),
        count(articles().select('id', head).eq('status', 'processing').abortSignal(signal)),
        count(articles().select('id', head).eq('status', 'failed').abortSignal(signal)),
        count(articles().select('id', head).eq('status', 'done').gte('summarized_at', new Date(now - DAY_MS).toISOString()).abortSignal(signal)),
      ]);
      return {
        enabled: newsIngestEnabled(), lastSuccessAt: time(state[0]?.last_success_at),
        lastStoryAt, lastSummaryAt, due, pending, processing, failed, doneToday,
      };
    }),
    part(async () => {
      const [usage, tokens] = await Promise.all([
        rows(client.from('news_quota_usage').select('bucket, used').in('bucket', ['gemini', 'gemini-brief']).eq('day', quotaDay).limit(2).abortSignal(signal)),
        rows(client.from('news_articles').select('input_tokens, output_tokens').gte('summarized_at', `${quotaDay}T00:00:00Z`).limit(1_000).abortSignal(signal)),
      ]);
      const used = (bucket: string) => Number(usage.find((row) => row.bucket === bucket)?.used ?? 0);
      const total = (column: string) => tokens.reduce((all, row) => all + (Number(row[column]) || 0), 0);
      return {
        usedToday: used('gemini'), limit: serverEnv.GEMINI_NEWS_DAILY_LIMIT,
        briefsToday: used('gemini-brief'), briefsLimit: serverEnv.GEMINI_BRIEF_DAILY_LIMIT,
        tokensIn: total('input_tokens'), tokensOut: total('output_tokens'),
      };
    }),
    part(async () => usageRows(await rows(client.from('news_quota_usage').select('bucket, day, used')
      .gte('day', new Date(now - (USAGE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)).limit(1_000).abortSignal(signal)), quotaDay)),
  ]);
  if (!answered) return UNREACHABLE(ms);
  return { db: { ok: true, ms }, alertRuns, pay, news, gemini, usage };
}
