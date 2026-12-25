import type { OpsLiveView } from './live';
import { failureText } from './failure-text';
import { BROWSER_STAGES, type OpsEventRow, type OpsLevel, type OpsMinute, type OpsServiceId, type OpsServiceState } from './types';

/*
 * What the operations screen works out from the data it was sent. Pure, and safe
 * for the browser: no supplier is named here, those arrive with the data.
 */

const MINUTE = 60_000;
const KEPT_EVENTS = 300;

/** Joins a small follow-up onto what is already on screen. A first look replaces it. */
export function mergeOpsView(held: OpsLiveView | null, next: OpsLiveView, followUp: boolean): OpsLiveView {
  if (!held || !followUp || next.store !== 'ready') return next;
  const oldest = Math.floor(next.at / MINUTE) - 60;
  const minutes = new Map<string, OpsMinute>();
  for (const row of [...held.minutes, ...next.minutes]) if (row.minute > oldest) minutes.set(`${row.minute}:${row.service}:${row.stage}`, row);
  const events = new Map<number, OpsEventRow>();
  for (const row of [...held.events, ...next.events]) if (row.at > next.at - 60 * MINUTE) events.set(row.id, row);
  return {
    ...next,
    minutes: [...minutes.values()],
    events: [...events.values()].sort((a, b) => a.id - b.id).slice(-KEPT_EVENTS),
  };
}

export interface OpsTotals { total: number; passed: number; failed: number; averageMs: number | null }

/** Skipped work was never attempted, so it is in none of these. */
export function opsTotals(rows: readonly OpsMinute[]): OpsTotals {
  let total = 0; let passed = 0; let failed = 0; let ms = 0; let timed = 0;
  for (const row of rows) {
    total += row.ok + row.slow + row.failed + row.empty;
    passed += row.ok + row.slow;
    failed += row.failed;
    ms += row.msTotal;
    timed += row.msCount;
  }
  return { total, passed, failed, averageMs: timed ? ms / timed : null };
}

export const lastMinutes = (view: OpsLiveView, count: number) =>
  view.minutes.filter((row) => row.minute > Math.floor(view.at / MINUTE) - count && row.stage !== 'page-load');

/** One cell a minute, placed by the minute of the hour. No call in a minute leaves it `none`. */
export function minuteRing(view: OpsLiveView): OpsLevel[] {
  const ring: OpsLevel[] = Array.from({ length: 60 }, () => 'none');
  for (const row of lastMinutes(view, 60)) {
    const at = row.minute % 60;
    if (row.failed) ring[at] = 'down';
    else if (row.slow && ring[at] !== 'down') ring[at] = 'slow';
    else if (row.ok && ring[at] === 'none') ring[at] = 'ok';
  }
  return ring;
}

export interface OpsPoint { minute: number; ms: number | null; failed: number; total: number }
export function minuteSeries(view: OpsLiveView, service: OpsServiceId): OpsPoint[] {
  const now = Math.floor(view.at / MINUTE);
  return Array.from({ length: 60 }, (_, i) => {
    const minute = now - 59 + i;
    const sum = opsTotals(view.minutes.filter((row) => row.minute === minute && row.service === service && !BROWSER_STAGES.has(row.stage)));
    return { minute, ms: sum.averageMs, failed: sum.failed, total: sum.total };
  });
}

export function failuresByService(view: OpsLiveView): Array<{ id: OpsServiceId; count: number }> {
  const counts = new Map<OpsServiceId, number>();
  for (const row of view.minutes) if (row.failed) counts.set(row.service, (counts.get(row.service) ?? 0) + row.failed);
  return [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
}

export function lastPassedAt(view: OpsLiveView, service: OpsServiceId): number | null {
  const passed = view.minutes.filter((row) => row.service === service && row.ok + row.slow > 0).map((row) => row.minute);
  const minute = passed.length ? Math.max(...passed) : null;
  const event = view.events.filter((row) => row.service === service && (row.status === 'ok' || row.status === 'slow')).at(-1)?.at ?? null;
  return event ?? (minute === null ? null : minute * MINUTE);
}

type Stop = OpsServiceId | 'core';
const JOB_TARGET: Readonly<Record<string, OpsServiceId>> = { news: 'news', alerts: 'price', valuation: 'db', 'daily-snapshot': 'db' };

/** The way a recorded event is drawn. A failure goes out to the service and comes back. */
export function lightPath(event: Pick<OpsEventRow, 'service' | 'stage' | 'status'>): Stop[] {
  const { service, stage } = event;
  if (event.status === 'failed') return ['core', service, 'core'];
  switch (service) {
    case 'price': case 'chart': case 'options': return [service, 'core', 'web'];
    case 'news': return stage === 'fetch' ? ['news', 'core', 'gemini'] : stage === 'dedupe' ? ['news', 'core', 'db'] : ['gemini', 'core', 'db'];
    case 'gemini': case 'pay': return [service, 'core', 'db'];
    case 'cron': return ['cron', 'core', JOB_TARGET[stage] ?? 'db'];
    default: return ['core', service];
  }
}

/** Green is delivered, red is not. An empty answer is red only while it is what is wrong. */
export function lightOk(event: Pick<OpsEventRow, 'service' | 'status'>, states: readonly OpsServiceState[]): boolean {
  if (event.status === 'empty') return !['slow', 'down'].includes(states.find((state) => state.id === event.service)?.level ?? 'none');
  return event.status !== 'failed';
}

/** One light for each thing that really happened; work that was skipped has none. */
export const hasLight = (event: Pick<OpsEventRow, 'status'>) => event.status !== 'skipped';

const LATE = new Set(['slow', 'late', 'missed']);
/** A word or two beside the name. The time it comes back is worth more than a word. */
export function stateWord(state: OpsServiceState, names: OpsLiveView['names'], short = false): string {
  if (state.level === 'down') return 'ต้องแก้';
  if (state.level !== 'slow') return '';
  if (state.cause === 'follow' && state.because) return `ช้าตาม${short ? names[state.because].short : names[state.because].name}`;
  if (state.backAt !== null) return `กลับ ${timeText(state.backAt)}`;
  return LATE.has(state.code ?? '') ? 'ช้า' : state.code === 'quota_near' ? 'ใกล้เต็ม' : 'รอหายเอง';
}

const STAGES: Readonly<Record<string, string>> = {
  quote: 'ดึงราคา', 'quote-fallback': 'ดึงราคาสำรอง', 'extended-hours-quote': 'ดึงราคานอกเวลา', breadth: 'คิดภาพรวมตลาด',
  'options-snapshots': 'ดึงข้อมูลออปชัน', fetch: 'ดึงข่าว', dedupe: 'ตัดข่าวซ้ำ', save: 'ตรวจและบันทึกข่าว',
  'news-summary': 'แปลและสรุปข่าว', 'news-overview': 'สรุปภาพรวมข่าว', 'news-brief': 'สรุปข่าวรายหุ้น', 'company-profile-translation': 'แปลข้อมูลบริษัท',
  'page-load': 'เปิดหน้าเว็บบนเครื่องผู้ใช้', 'news-read': 'แสดงข่าวให้ผู้อ่าน', financials: 'ส่งงบการเงิน', 'key-statistics': 'ส่งสถิติสำคัญ', 'options-signal': 'ส่งสัญญาณออปชัน', 'valuation-read': 'ส่งมูลค่าเหมาะสม',
  overview: 'ส่งหน้าภาพรวม', 'industry-chart': 'ส่งกราฟอุตสาหกรรม', fx: 'ส่งอัตราแลกเปลี่ยน', 'stock-plans': 'แผนหุ้นของผู้ใช้', 'planner-price': 'ส่งราคาให้แผนหุ้น',
  simulations: 'ผลจำลองของผู้ใช้', 'simulations-run': 'คำนวณผลจำลอง', 'profile-translate': 'ส่งคำแปลข้อมูลบริษัท',
  push: 'ส่งแจ้งเตือนเข้าเครื่อง',
  webhook: 'รับ webhook', write: 'บันทึกข้อมูล', browser: 'error ในเครื่องผู้ใช้', 'market-api': 'ส่งข้อมูลให้หน้าเว็บ',
  'release-figures': 'ดึงตัวเลขเศรษฐกิจ', alerts: 'รอบแจ้งเตือน', news: 'รอบข่าว', valuation: 'รอบมูลค่าหุ้น', 'daily-snapshot': 'รอบภาพรายวัน',
};
export function stageText(event: Pick<OpsEventRow, 'service' | 'stage'>): string {
  return STAGES[event.stage] ?? (event.service === 'chart' ? `ดึงกราฟ (${event.stage})`
    : event.service === 'web' ? `ส่งข้อมูลให้หน้าเว็บ (${event.stage.replace(/^market-/, '')})` : event.stage);
}

export const msText = (ms: number | null) => ms === null ? '—' : ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} วิ`;

export function eventText(event: OpsEventRow): string {
  const { meta } = event;
  const result = event.status === 'failed' ? `ไม่ผ่าน: ${event.message ?? failureText(event.code)}`
    : event.status === 'empty' ? 'ตอบมาแต่ไม่มีข้อมูล'
      : event.status === 'skipped' ? event.code === 'paused' ? 'ข้าม เพราะหยุด AI ไว้' : 'ไม่ต้องทำ'
        : event.code === 'incomplete' ? 'ได้ข้อมูลไม่ครบ' : event.status === 'slow' ? 'สำเร็จ แต่ช้าหรือไม่ครบ' : 'สำเร็จ';
  const extra = event.stage === 'fetch' && meta.fetched !== undefined ? ` · ${meta.fetched} ข่าว`
    : event.stage === 'dedupe' && meta.created !== undefined ? ` · ใหม่ ${meta.created} ซ้ำ ${meta.repeated ?? 0}` : '';
  return `${stageText(event)} · ${result}${extra}${event.ms === null ? '' : ` · ${msText(event.ms)}`}`;
}

const inBangkok = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', ...options });
const CLOCK = inBangkok({ hour: '2-digit', minute: '2-digit', second: '2-digit' });
const SHORT = inBangkok({ hour: '2-digit', minute: '2-digit' });
export const clockText = (at: number) => CLOCK.format(at);
export const timeText = (at: number) => SHORT.format(at);

export function sinceText(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / MINUTE));
  if (minutes < 1) return 'เมื่อครู่';
  if (minutes < 60) return `${minutes} นาทีก่อน`;
  return minutes < 2_880 ? `${Math.floor(minutes / 60)} ชม.ก่อน` : `${Math.floor(minutes / 1_440)} วันก่อน`;
}
export function lengthText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  return minutes < 1 ? 'ไม่ถึงนาที' : minutes < 60 ? `${minutes} นาที` : `${(minutes / 60).toFixed(1)} ชม.`;
}
