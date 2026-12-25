import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createAdminClient } from '@/src/lib/supabase/admin';
import type { Database } from '@/src/types/database';
import type { OpsWeek, OpsWeekAnswer } from './history';
import { isMissingOpsSchema } from './sink';
import { OPS_JOBS, OPS_SERVICES, OPS_STATUSES, type OpsReport, type OpsServiceState, type OpsStoreData, type OpsStoreState } from './types';

const time = z.string().transform((value, context) => {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) { context.addIssue({ code: 'custom', message: 'bad time' }); return z.NEVER; }
  return parsed;
});
const text = z.string().nullable();
const event = z.object({
  id: z.number(), at: time, service: z.enum(OPS_SERVICES), stage: z.string(), status: z.enum(OPS_STATUSES),
  ms: z.number().nullable(), code: text, message: text, provider: text, attempts: z.number().nullable(),
  trace: text, build: text, meta: z.record(z.string(), z.number()),
});
const snapshot = z.object({
  last_id: z.number(),
  events: z.array(event),
  recent: z.array(event),
  minutes: z.array(z.object({
    minute: z.number(), service: z.enum(OPS_SERVICES), stage: z.string(), ok: z.number(), slow: z.number(),
    failed: z.number(), empty: z.number(), skipped: z.number(), ms_total: z.number(), ms_count: z.number(),
  }).transform(({ ms_total: msTotal, ms_count: msCount, ...row }) => ({ ...row, msTotal, msCount }))),
  jobs: z.array(z.object({
    job: z.enum(OPS_JOBS), started_at: time, finished_at: time, status: z.enum(['ok', 'partial', 'failed']), code: text,
  }).transform((row) => ({
    job: row.job, startedAt: row.started_at, finishedAt: row.finished_at, status: row.status, code: row.code,
    ms: row.finished_at - row.started_at,
  }))),
  incidents: z.array(z.object({
    id: z.number(), service: z.enum(OPS_SERVICES), code: z.string(), level: z.enum(['slow', 'down']), headline: z.string(),
    build: text, opened_at: time, closed_at: time.nullable(),
  }).transform((row) => ({
    id: row.id, service: row.service, code: row.code, level: row.level, headline: row.headline, build: row.build,
    openedAt: row.opened_at, closedAt: row.closed_at,
  }))),
  ai_paused_until: time.nullable(),
});

const week = z.object({
  slot: z.number(),
  rows: z.array(z.object({
    slot: z.number(), service: z.enum(OPS_SERVICES), passed: z.number(), failed: z.number(), empty: z.number(),
    ms_total: z.number(), ms_count: z.number(),
  }).transform(({ ms_total: msTotal, ms_count: msCount, ...row }) => ({ ...row, msTotal, msCount }))),
});
export const parseOpsWeek = (raw: unknown): OpsWeek | null => week.safeParse(raw).data ?? null;

/** Read when an operator opens the week, not with the five-second look. */
export async function readOpsWeek(client: SupabaseClient<Database>): Promise<OpsWeekAnswer> {
  try {
    const { data, error } = await client.rpc('admin_ops_history').abortSignal(AbortSignal.timeout(5_000));
    if (error) return { state: isMissingOpsSchema(error.code) ? 'missing' : 'unavailable' };
    const parsed = parseOpsWeek(data);
    return parsed ? { state: 'ready', week: parsed } : { state: 'unavailable' };
  } catch {
    return { state: 'unavailable' };
  }
}

export const unreadStore = (state: OpsStoreState): OpsStoreData => ({
  state, lastId: 0, events: [], minutes: [], recent: [], jobs: [], incidents: [], aiPausedUntil: null,
});

export function parseOpsSnapshot(raw: unknown): OpsStoreData {
  const parsed = snapshot.safeParse(raw);
  if (!parsed.success) return unreadStore('unavailable');
  const { last_id: lastId, ai_paused_until: aiPausedUntil, ...rest } = parsed.data;
  return { state: 'ready', lastId, aiPausedUntil, ...rest };
}

/**
 * An operator's own session goes through the function that checks the role again.
 * The server's own checks have no operator and use the service key.
 */
export async function readOpsStore(
  input: { client: SupabaseClient<Database> | null; as: 'operator' | 'server'; after?: number | null },
): Promise<OpsStoreData> {
  if (!input.client) return unreadStore('unavailable');
  try {
    const { data, error } = await input.client
      .rpc(input.as === 'operator' ? 'admin_ops_snapshot' : 'ops_snapshot', { p_after: input.after ?? null })
      .abortSignal(AbortSignal.timeout(2_500));
    if (error) return unreadStore(isMissingOpsSchema(error.code) ? 'missing' : 'unavailable');
    return parseOpsSnapshot(data);
  } catch {
    return unreadStore('unavailable');
  }
}

/** Fails open: when the switch cannot be read, the news job works as it always has. */
export async function readAiPausedUntil(): Promise<number | null> {
  try {
    const client = createAdminClient();
    if (!client) return null;
    const { data, error } = await client.rpc('ops_ai_paused_until').abortSignal(AbortSignal.timeout(2_000));
    const until = error || typeof data !== 'string' ? Number.NaN : Date.parse(data);
    return Number.isFinite(until) && until > Date.now() ? until : null;
  } catch {
    return null;
  }
}

/** Only root causes become incidents; a follower is part of the incident that caused it. */
export async function syncOpsIncidents(
  client: SupabaseClient<Database>, report: OpsReport, build: string | null, startOf: (state: OpsServiceState) => number | null,
): Promise<void> {
  await client.rpc('ops_sync_incidents', {
    p_open: report.services.filter((state) => state.cause === 'root').map((state) => {
      const start = startOf(state);
      return {
        service: state.id, code: state.code ?? 'unknown', level: state.level, headline: state.headline, build,
        // Ignored by the function until 202612250004 is run.
        opened_at: start === null ? null : new Date(start).toISOString(),
      };
    }),
    p_measured: report.services.filter((state) => state.level !== 'none' && state.cause !== 'follow').map((state) => state.id),
  }).abortSignal(AbortSignal.timeout(2_000));
}
