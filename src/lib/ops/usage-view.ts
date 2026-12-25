import { USAGE_PROVIDERS, usageLimits } from './usage-catalog';

export interface OpsUsageRow {
  id: string;
  name: string;
  today: number;
  failedToday: number;
  /** Average of the earlier days that were counted, at most six; null on the first day. */
  usual: number | null;
  /** Null: nobody has confirmed it. */
  limit: number | null;
}

export const USAGE_DAYS = 7;

/** Rows of the daily counter, as one line a service. Closest to its limit first, then busiest. */
export function usageRows(
  rows: ReadonlyArray<Record<string, unknown>>, today: string, limits = usageLimits(),
): OpsUsageRow[] {
  const used = (bucket: string, day: string) =>
    Number(rows.find((row) => row.bucket === bucket && String(row.day).slice(0, 10) === day)?.used ?? 0);
  // A day the counter was running, whoever was asked: a quiet service had a real zero then.
  const earlier = [...new Set(rows.filter((row) => String(row.bucket).startsWith('use:')).map((row) => String(row.day).slice(0, 10)))].filter((day) => day < today);
  const share = (row: OpsUsageRow) => row.limit ? row.today / row.limit : 0;
  return USAGE_PROVIDERS.map(({ id, name }): OpsUsageRow => ({
    id, name, today: used(`use:${id}`, today), failedToday: used(`bad:${id}`, today),
    usual: earlier.length ? Math.round(earlier.reduce((all, day) => all + used(`use:${id}`, day), 0) / earlier.length) : null,
    limit: limits.get(id) ?? null,
  })).filter((row) => row.today > 0 || (row.usual ?? 0) > 0)
    .sort((a, b) => share(b) - share(a) || b.today - a.today || (b.usual ?? 0) - (a.usual ?? 0));
}
