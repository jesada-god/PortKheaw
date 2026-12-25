import { lastSnapshotDue, latestJobs, OPS_JOB_RULES } from './health';
import { BROWSER_STAGES, type OpsEvidence, type OpsServiceState, type OpsStoreData } from './types';

const MINUTE = 60_000;
/** The run of failures ends where this many calls passed in a row. */
const CLEAN_PASSES = 3;
/** Read from a count or a table, which says that something is wrong but not since when. */
const NO_START = new Set(['slow', 'incomplete', 'quota_near', 'quota_full', 'dead_letter', 'retrying', 'db_unreachable']);

/**
 * When the trouble a service is in began, from the evidence itself.
 *
 * Incidents are written by jobs that run a few times an hour, so the time of the
 * check can be a quarter of an hour late. Null means the evidence does not say,
 * and the time of the check is then the honest answer.
 */
export function incidentStart(
  state: OpsServiceState, input: { store: OpsStoreData; evidence: OpsEvidence; now: number },
): number | null {
  const { store, evidence, now } = input;
  if (store.state !== 'ready' || NO_START.has(state.code ?? '')) return null;
  if (state.id === 'cron') return jobTrouble(store, evidence, now);
  if (state.code === 'late') return state.lastAt === null ? null : state.lastAt + 15 * MINUTE;

  const bad = state.code === 'empty' ? 'empty' as const : 'failed' as const;
  let start: number | null = null;
  let passes = 0;
  for (const row of store.recent) {
    if (row.service !== state.id || row.status === 'skipped' || (row.service === 'web' && BROWSER_STAGES.has(row.stage))) continue;
    if (state.id === 'news' && row.stage !== 'fetch') continue;
    if (row.status === bad) { start = row.at; passes = 0; }
    else if (start !== null && (row.status === 'ok' || row.status === 'slow') && ++passes >= CLEAN_PASSES) return start;
  }
  // Only the latest calls are kept as rows. The counts go back a full hour.
  const minutes = new Map<number, { bad: number; passed: number }>();
  for (const row of store.minutes) {
    if (row.service !== state.id || BROWSER_STAGES.has(row.stage) || (state.id === 'news' && row.stage !== 'fetch')) continue;
    const tally = minutes.get(row.minute) ?? { bad: 0, passed: 0 };
    tally.bad += row[bad];
    tally.passed += row.ok + row.slow;
    minutes.set(row.minute, tally);
  }
  const from = start === null ? Infinity : Math.floor(start / MINUTE);
  for (const [minute, tally] of [...minutes].filter(([at]) => at < from).sort(([a], [b]) => b - a)) {
    if (tally.bad) { start = minute * MINUTE; passes = 0; }
    else if (start !== null && (passes += tally.passed) >= CLEAN_PASSES) break;
  }
  return start;
}

/** The earliest of: the first of the failed runs in a row, and the first round that never came. */
function jobTrouble(store: OpsStoreData, evidence: OpsEvidence, now: number): number | null {
  const starts: number[] = [];
  for (const latest of latestJobs(store, evidence)) {
    if (latest.job === 'news' && evidence.news && !evidence.news.enabled) continue;
    if (latest.status !== 'ok') {
      let first = latest.startedAt;
      for (const run of store.jobs.filter((row) => row.job === latest.job).sort((a, b) => b.startedAt - a.startedAt)) {
        if (run.status === 'ok') break;
        first = Math.min(first, run.startedAt);
      }
      starts.push(first);
      continue;
    }
    const every = OPS_JOB_RULES[latest.job].everyMinutes;
    const due = every === null ? lastSnapshotDue(now) : latest.startedAt + every * MINUTE;
    if (latest.startedAt < due && now - due > (every === null ? 20 : 5) * MINUTE) starts.push(due);
  }
  return starts.length ? Math.min(...starts) : null;
}
