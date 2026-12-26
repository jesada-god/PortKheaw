/*
  When a company still waiting for its first value will have one. The job runs at
  minutes 8, 18 … 58 of every hour, weekends included
  (supabase/migrations/202612250002_fair_value_cron.sql), and takes under a minute.
*/

const MINUTE = 60_000;
const EVERY = 10 * MINUTE;
const OFFSET = 8 * MINUTE;
/** From the start of a run to its values being saved. */
const RUN = MINUTE;
/** Two missed runs and some room: past this the wait is not the normal one. */
const LATE = 30 * MINUTE;

/** The queue row, without the error text, which never leaves the server. */
export interface QueueRow { createdAt: string; digestAt: string | null; attempts: number; nextAttemptAt: string | null }

/**
 * `first`: waiting for its first run. `retry`: its accounts could not be read, and
 * will be tried again. `again`: being redone after a share split. `late`: longer
 * than it should take. `full`: not in the queue, which has no room.
 */
export type ValuationWait = { step: 'first' | 'retry' | 'again' | 'late'; readyAt: string } | { step: 'full'; readyAt: null };

/** When the first run starting after `from` will have saved its values. */
function readyAfter(from: number): string {
  return new Date((Math.floor((from - OFFSET) / EVERY) + 1) * EVERY + OFFSET + RUN).toISOString();
}

export function valuationWait(row: QueueRow | null, now: number, redoing = false): ValuationWait {
  if (!row) return { step: 'full', readyAt: null };
  const retryAt = row.nextAttemptAt === null ? Number.NaN : Date.parse(row.nextAttemptAt);
  if (row.attempts > 0 && retryAt > now) return { step: 'retry', readyAt: readyAfter(retryAt) };
  const readyAt = readyAfter(now);
  if (row.attempts > 0) return { step: 'retry', readyAt };
  if (redoing) return { step: 'again', readyAt };
  return { step: now - Date.parse(row.digestAt ?? row.createdAt) > LATE ? 'late' : 'first', readyAt };
}
