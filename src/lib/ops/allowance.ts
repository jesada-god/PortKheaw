import { ALLOWANCE_CODES, nextQuotaDay } from './colour';
import type { OpsLiveView } from './live';

/*
 * The allowance page: what each supplier was asked today, how full that is where
 * a limit is known, and when it starts again. Pure, and safe for the browser:
 * the suppliers' names arrive with the data.
 */

const DAY_MS = 86_400_000;
/** A refusal says it is spent now. Without a time it is believed for this long. */
const REFUSED_FOR_MS = 15 * 60_000;

export interface Allowance {
  id: string;
  name: string;
  today: number;
  failedToday: number;
  usual: number | null;
  limit: number | null;
  /** Yellow or green only: a spent allowance comes back by itself. Grey where no limit is known. */
  level: 'ok' | 'slow' | 'none';
  word: string;
  spent: boolean;
  backAt: number | null;
  /** When it runs out at today's pace. */
  fullAt: number | null;
}

/** When today's allowance runs out at today's pace; null when it will last until it refills. */
export function quotaFullAt(used: number, limit: number, now: number): number | null {
  const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const elapsed = now - dayStart;
  if (used <= 0 || limit <= 0 || used >= limit || elapsed < 30 * 60_000) return null;
  const at = dayStart + elapsed * limit / used;
  return at < dayStart + DAY_MS ? Math.round(at) : null;
}

/** The latest call to a supplier was refused for the allowance, and until when. */
function refusal(view: OpsLiveView, id: string): { until: number | null } | null {
  const last = view.events.filter((row) => row.provider === id && row.status !== 'skipped' && row.code !== 'circuit_open').at(-1);
  if (!last || last.status !== 'failed' || !ALLOWANCE_CODES.has(last.code ?? '')) return null;
  const until = typeof last.meta.retryAfter === 'number' ? last.at + last.meta.retryAfter * 1_000 : null;
  if (until === null ? view.at - last.at > REFUSED_FOR_MS : until <= view.at) return null;
  return { until };
}

export function allowances(view: OpsLiveView): Allowance[] {
  const counted = view.usage ?? [];
  const model = counted.find((row) => row.id === 'gemini');
  // The count that stops the calls wins over the one that only watches them.
  const rows = view.quota ? [{
    ...(model ?? { id: 'gemini', failedToday: 0, usual: null }), name: view.names.gemini.name, today: view.quota.usedToday, limit: view.quota.limit || null,
  }, ...(!view.quota.briefsLimit ? [] : [{
    id: 'gemini-brief', failedToday: 0, usual: null, name: `${view.names.gemini.name} · สรุปข่าวรายหุ้น`,
    today: view.quota.briefsToday ?? 0, limit: view.quota.briefsLimit,
  }]), ...counted.filter((row) => row.id !== 'gemini')] : counted;
  return rows.map((row): Allowance => {
    const ours = view.quota !== null && (row.id === 'gemini' || row.id === 'gemini-brief');
    const refused = refusal(view, row.id);
    const spent = refused !== null || (row.limit !== null && row.today >= row.limit);
    const near = !spent && row.limit !== null && row.today >= row.limit * 0.8;
    return {
      ...row, spent, level: spent || near ? 'slow' : row.limit === null ? 'none' : 'ok',
      word: spent ? 'เต็ม' : near ? 'ใกล้เต็ม' : row.limit === null ? 'ไม่ทราบเพดาน' : 'ใช้ได้',
      backAt: ours && row.limit !== null && row.today >= row.limit ? nextQuotaDay(view.at) : refused?.until ?? null,
      fullAt: row.limit === null ? null : quotaFullAt(row.today, row.limit, view.at),
    };
  }).sort((a, b) => Number(b.level === 'slow') - Number(a.level === 'slow'));
}
