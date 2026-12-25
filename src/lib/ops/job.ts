import 'server-only';
import type { NextResponse } from 'next/server';
import { createAdminClient } from '@/src/lib/supabase/admin';
import { readOpsEvidence } from './evidence';
import { sendOpsAlerts } from './alert';
import { evaluateOps } from './health';
import { incidentStart } from './incident-start';
import { flushOpsEvents, opsEventsEnabled, recordOpsEvent, recordOpsJob, withOpsTrace } from './record';
import { readOpsStore, syncOpsIncidents } from './store';
import type { OpsJobId } from './types';

export interface OpsJobOutcome { status: 'ok' | 'partial' | 'failed'; code?: string | null }

/**
 * Runs a scheduled job and writes down how it went.
 *
 * The job's own answer is returned untouched and its own exception is thrown on.
 * `outcome` reads the job's result; without a better word, a 5xx is a failure.
 */
export function observeJob(
  job: OpsJobId,
  run: (report: (outcome: OpsJobOutcome) => void) => Promise<NextResponse>,
): Promise<NextResponse> {
  return withOpsTrace(async () => {
    const startedAt = Date.now();
    let outcome: OpsJobOutcome | null = null;
    try {
      const response = await run((next) => { outcome = next; });
      outcome ??= response.status >= 500 ? { status: 'failed', code: `http_${response.status}` } : { status: 'ok' };
      return response;
    } catch (cause) {
      outcome = { status: 'failed', code: 'job_threw' };
      throw cause;
    } finally {
      await finish(job, startedAt, outcome ?? { status: 'failed', code: 'job_threw' });
    }
  });
}

async function finish(job: OpsJobId, startedAt: number, outcome: OpsJobOutcome): Promise<void> {
  try {
    const finishedAt = Date.now();
    recordOpsJob({ job, startedAt, finishedAt, status: outcome.status, code: outcome.code ?? null });
    recordOpsEvent({
      service: 'cron', stage: job, ms: finishedAt - startedAt, code: outcome.code ?? null,
      status: outcome.status === 'ok' ? 'ok' : outcome.status === 'partial' ? 'slow' : 'failed',
    });
    await flushOpsEvents();
    // Every job keeps the incident list, so it is written with nobody watching. One of them is
    // called by another scheduler, and is what notices that the first scheduler has stopped.
    await keepIncidents().catch(() => undefined);
    // How the first write went is known only now, and a job may be this server's last request.
    await flushOpsEvents();
  } catch {
    // A job that did its work has succeeded, whatever happened to the note about it.
  }
}

async function keepIncidents(): Promise<void> {
  const client = createAdminClient();
  if (!client || !opsEventsEnabled()) return;
  const store = await readOpsStore({ client, as: 'server' });
  if (store.state !== 'ready') return;
  const seen = { evidence: await readOpsEvidence(), store, now: Date.now() };
  const build = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null;
  await syncOpsIncidents(client, evaluateOps(seen), build, (state) => incidentStart(state, seen));
  await sendOpsAlerts(client);
}
