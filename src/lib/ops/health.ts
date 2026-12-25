import { isTradingDate, marketSession } from '@/src/lib/market-data/market-session';
import { colourOf, fixOf } from './colour';
import { failureText } from './failure-text';
import {
  BROWSER_STAGES, OPS_SERVICES,
  type OpsEvidence, type OpsEventRow, type OpsJobId, type OpsJobRow, type OpsLevel,
  type OpsNewsStep, type OpsReport, type OpsServiceId, type OpsServiceState, type OpsStoreData, type OpsTally,
} from './types';

export { FAILURE_TEXT, failureText } from './failure-text';

/*
 * What colour a service is, decided from what actually happened.
 *
 * Pure: no clock, no database, no configuration read. The rule that matters most
 * is the first one — nothing observed is `none`, never `ok`. A key being present
 * in the environment is not evidence that the service behind it works.
 */

const MINUTE = 60_000;
/** Green again only after this many passes in a row, so a colour cannot flicker. */
const RECOVERY_PASSES = 3;
const RELATED_WITHIN_MS = 15 * MINUTE;

export interface OpsJobRule { label: string; everyMinutes: number | null }
/** `null`: runs on its own calendar, checked by `lastSnapshotDue`. */
export const OPS_JOB_RULES: Readonly<Record<OpsJobId, OpsJobRule>> = {
  alerts: { label: 'แจ้งเตือน', everyMinutes: 15 },
  news: { label: 'ข่าว', everyMinutes: 15 },
  valuation: { label: 'มูลค่าหุ้น', everyMinutes: 10 },
  'daily-snapshot': { label: 'ภาพรายวัน', everyMinutes: null },
};

/** Whose failure can explain whose. */
const UPSTREAM: Readonly<Record<OpsServiceId, readonly OpsServiceId[]>> = {
  price: [], chart: [], options: [], db: [],
  cron: ['db'],
  news: ['db', 'cron'],
  gemini: ['db', 'cron', 'news'],
  pay: ['db'],
  web: ['db', 'price'],
};

/** `level` here is how bad it looks: `slow` for some of it, `down` for all of it. `colourOf` then picks the colour. */
type Draft = Omit<OpsServiceState, 'cause' | 'because' | 'fix' | 'overdue'> & { own: boolean };

const timeOf = (at: number) => new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit',
}).format(new Date(at));

export function agoText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / MINUTE));
  if (minutes < 1) return 'เมื่อครู่';
  if (minutes < 60) return `${minutes} นาทีก่อน`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} ชั่วโมงก่อน` : `${Math.floor(hours / 24)} วันก่อน`;
}

/** 06:00–20:00 in New York on a trading day: when a silent news feed is suspicious. */
export function newsHoursActive(at: number): boolean {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  const hour = Number(parts.hour);
  return isTradingDate(`${parts.year}-${parts.month}-${parts.day}`) && hour >= 6 && hour < 20;
}

/** The latest weekday 21:10 UTC, which is when `vercel.json` fires the capture. */
export function lastSnapshotDue(now: number): number {
  const due = new Date(now);
  due.setUTCHours(21, 10, 0, 0);
  while (due.valueOf() > now || due.getUTCDay() === 0 || due.getUTCDay() === 6) due.setUTCDate(due.getUTCDate() - 1);
  return due.valueOf();
}

const passed = (row: OpsEventRow) => row.status === 'ok' || row.status === 'slow';
const attempted = (row: OpsEventRow) => row.status !== 'skipped';

function leading(rows: readonly OpsEventRow[], test: (row: OpsEventRow) => boolean): number {
  const index = rows.findIndex((row) => !test(row));
  return index === -1 ? rows.length : index;
}

/** A run of failures has just ended and the passes since are still too few. */
function recovering(rows: readonly OpsEventRow[]): boolean {
  const passes = leading(rows, passed);
  return passes > 0 && passes < RECOVERY_PASSES
    && leading(rows.slice(passes), (row) => row.status === 'failed') >= RECOVERY_PASSES;
}

/** Why the latest call failed. "We stopped asking" is not why, so what led to it is preferred. */
const failedCode = (rows: readonly OpsEventRow[]): string | null =>
  (rows.find((row) => row.status === 'failed' && row.code !== 'circuit_open') ?? rows.find((row) => row.status === 'failed'))?.code ?? null;

interface Sum { total: number; passed: number; failed: number; averageMs: number | null }
function sum(rows: readonly OpsTally[]): Sum {
  let total = 0; let good = 0; let failed = 0; let msTotal = 0; let msCount = 0;
  for (const row of rows) {
    total += row.ok + row.slow + row.failed + row.empty;
    good += row.ok + row.slow;
    failed += row.failed;
    msTotal += row.msTotal;
    msCount += row.msCount;
  }
  return { total, passed: good, failed, averageMs: msCount ? msTotal / msCount : null };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} วินาที`;

export function evaluateOps(input: { evidence: OpsEvidence; store: OpsStoreData; now: number }): OpsReport {
  const { evidence, store, now } = input;
  const storeReady = store.state === 'ready';
  const minuteNow = Math.floor(now / MINUTE);
  const rowsOf = (service: OpsServiceId, stage?: string) => storeReady
    ? store.recent.filter((row) => row.service === service && attempted(row) && (!stage || row.stage === stage)) : [];
  const windowOf = (service: OpsServiceId, minutes: number, skip?: ReadonlySet<string>) => sum(
    storeReady ? store.minutes.filter((row) => row.service === service && !skip?.has(row.stage)
      && row.minute > minuteNow - minutes && row.minute <= minuteNow) : [],
  );
  const draft = (
    id: OpsServiceId, level: OpsLevel, headline: string, detail: string,
    extra: { code?: string | null; own?: boolean; lastAt?: number | null; backAt?: number | null } = {},
  ): Draft => ({
    id, level, headline, detail, code: extra.code ?? null, own: extra.own ?? false, backAt: extra.backAt ?? null,
    lastAt: extra.lastAt ?? rowsOf(id)[0]?.at ?? null,
  });
  const noData = (id: OpsServiceId, detail?: string) => draft(id, 'none', 'ยังไม่มีข้อมูล',
    detail ?? (storeReady ? 'ไม่มีการเรียกใน 60 นาทีที่ผ่านมา' : 'ยังไม่ได้เปิดที่เก็บเหตุการณ์'));
  const failing = (id: OpsServiceId, rows: readonly OpsEventRow[], detail: string) => {
    const code = failedCode(rows);
    return draft(id, 'down', failureText(code), detail, { code, own: true });
  };

  function price(): Draft {
    const rows = rowsOf('price');
    const near = windowOf('price', 5);
    const closed = marketSession(new Date(now)) === 'CLOSED';
    if (!rows.length && !near.total) {
      return closed && storeReady
        ? draft('price', 'none', 'ตลาดปิด', 'ตลาดหุ้นสหรัฐปิดอยู่ ยังไม่มีใครเรียกราคา', { code: 'market_closed' })
        : noData('price');
    }
    if (near.total >= 5 && near.failed / near.total >= 0.5) {
      return failing('price', rows, `พัง ${near.failed} จาก ${near.total} ครั้งใน 5 นาที`);
    }
    const primaryFailed = rows.find((row) => row.status === 'failed' && now - row.at < 5 * MINUTE);
    if (primaryFailed && rows.some((row) => row.provider === 'yahoo' && passed(row) && row.at > primaryFailed.at)) {
      return draft('price', 'slow', 'ใช้ราคาสำรอง', failureText(primaryFailed.code), { code: primaryFailed.code, own: true });
    }
    return general('price', rows, near, 0.95, 3_000);
  }

  function general(id: OpsServiceId, rows: readonly OpsEventRow[], near: Sum, target: number, slowMs: number): Draft {
    if (recovering(rows)) return draft(id, 'slow', 'กำลังฟื้นตัว', 'ผ่านแล้วแต่ยังไม่ครบ 3 ครั้งติดกัน', { code: 'recovering', own: true });
    // Not one pass and several failures running is not "now and then".
    if (near.failed >= 3 && !near.passed && leading(rows, (row) => row.status === 'failed') >= 3) {
      return failing(id, rows, `ไม่ผ่านเลย ${near.failed} ครั้งใน 5 นาที`);
    }
    if (near.total && near.passed / near.total < target) {
      const code = failedCode(rows);
      return draft(id, 'slow', 'พังเป็นบางครั้ง', `ผ่าน ${near.passed} จาก ${near.total} ครั้ง · ${failureText(code)}`, { code, own: true });
    }
    if (near.averageMs !== null && near.averageMs > slowMs) {
      return draft(id, 'slow', 'ตอบช้า', `เฉลี่ย ${seconds(near.averageMs)}`, { code: 'slow' });
    }
    const latest = rows[0];
    if (!near.total && latest && !passed(latest)) {
      return draft(id, 'slow', 'ครั้งล่าสุดไม่ผ่าน', `${failureText(latest.code)} · ${agoText(now - latest.at)}`, { code: latest.code, own: true });
    }
    return draft(id, 'ok', 'ปกติ', near.total
      ? `ผ่าน ${near.passed} จาก ${near.total} ครั้งล่าสุด`
      : `ครั้งล่าสุดผ่าน · ${agoText(now - (latest?.at ?? now))}`);
  }

  function chart(): Draft {
    const rows = rowsOf('chart');
    const near = windowOf('chart', 10);
    if (!rows.length && !near.total) return noData('chart');
    if (leading(rows, (row) => row.status === 'failed') >= 3 || rows[0]?.code === 'circuit_open') {
      return failing('chart', rows, 'พังติดกันหลายครั้ง');
    }
    return general('chart', rows, near, 0.95, 4_000);
  }

  function options(): Draft {
    const rows = rowsOf('options');
    const near = windowOf('options', 10);
    if (!rows.length && !near.total) return noData('options');
    const latest = rows[0];
    const limited = rows.slice(0, 10).filter((row) => row.code === 'rate-limited' || row.code === 'http_429').length;
    const refused = latest?.status === 'failed'
      && ['provider-unauthorized', 'forbidden', 'http_401', 'http_403', 'no_usable_data', 'circuit_open'].includes(latest.code ?? '');
    if (refused || limited >= 2 || leading(rows, (row) => row.status === 'failed') >= 3) {
      return failing('options', rows, 'ข้อมูลออปชันและภาพรวมตลาดอาจไม่อัปเดต');
    }
    if (latest?.code === 'incomplete') return draft('options', 'slow', 'ได้หุ้นไม่ครบ', 'ภาพรวมตลาดคิดจากหุ้นบางส่วน', { code: 'incomplete' });
    return general('options', rows, near, 0.95, 8_000);
  }

  function news(): Draft {
    const facts = evidence.news;
    if (facts && !facts.enabled) return draft('news', 'none', 'ปิดการดึงข่าวไว้', 'สวิตช์งานข่าวปิดอยู่', { code: 'disabled' });
    const rows = rowsOf('news', 'fetch');
    const failures = leading(rows, (row) => row.status === 'failed');
    if (failures >= 2) return failing('news', rows, `ดึงข่าวพัง ${failures} รอบติดกัน`);
    const active = newsHoursActive(now);
    // A gap outside news hours neither counts nor breaks the run of empty rounds.
    const empties = leading(rows.filter((row) => newsHoursActive(row.at)), (row) => row.status === 'empty');
    if (active && empties >= 2) {
      return draft('news', empties >= 4 ? 'down' : 'slow', 'ตอบมาแต่ไม่มีข่าว', `ว่างติดกัน ${empties} รอบในช่วงที่ควรมีข่าว`, { code: 'empty', own: true });
    }
    if (failures === 1) return draft('news', 'slow', 'รอบล่าสุดดึงไม่ได้', failureText(rows[0]!.code), { code: rows[0]!.code, own: true });
    const lastAt = facts?.lastSuccessAt ?? rows.find((row) => row.status !== 'failed')?.at ?? null;
    if (lastAt === null) return noData('news', facts ? 'ยังไม่เคยดึงข่าวสำเร็จ' : undefined);
    if (now - lastAt > 25 * MINUTE) {
      return draft('news', 'slow', 'รอบข่าวช้า', `สำเร็จล่าสุด ${agoText(now - lastAt)}`, { code: 'late', lastAt });
    }
    // Without the event store an empty round leaves no trace except this one.
    if (!rows.length && active && facts?.lastStoryAt && now - facts.lastStoryAt > 3 * 60 * MINUTE) {
      return draft('news', 'slow', 'ตอบมาแต่ไม่มีข่าว', `ข่าวใหม่ล่าสุดเข้า ${agoText(now - facts.lastStoryAt)}`, { code: 'empty', own: true, lastAt });
    }
    return draft('news', 'ok', active ? 'ปกติ' : 'ปกติ (ช่วงข่าวน้อย)', `ดึงสำเร็จ ${agoText(now - lastAt)}`, { lastAt });
  }

  function gemini(): Draft {
    if (store.aiPausedUntil && store.aiPausedUntil > now) {
      return draft('gemini', 'none', 'แอดมินหยุดไว้', `เปิดเองเวลา ${timeOf(store.aiPausedUntil)} น.`, { code: 'paused', backAt: store.aiPausedUntil });
    }
    const quota = evidence.gemini;
    const waiting = evidence.news?.due ?? 0;
    const full = quota !== null && quota.limit > 0 && quota.usedToday >= quota.limit;
    if (full && waiting > 0) {
      return draft('gemini', 'down', 'โควตาวันนี้เต็ม', `ใช้ ${quota.usedToday}/${quota.limit} · ข่าวรอสรุป ${waiting}`, { code: 'quota_full', own: true });
    }
    const rows = rowsOf('gemini').slice(0, 10);
    const limited = rows.filter((row) => row.code === 'http_429' || row.code === 'rate-limited').length;
    if (leading(rows, (row) => row.status === 'failed') >= 3 || limited >= 2) return failing('gemini', rows, 'พังติดกันหลายครั้ง ข่าวจะค้างรอสรุป');
    if (recovering(rows)) return draft('gemini', 'slow', 'กำลังฟื้นตัว', 'ผ่านแล้วแต่ยังไม่ครบ 3 ครั้งติดกัน', { code: 'recovering', own: true });
    const good = rows.filter(passed);
    if (rows.length && good.length / rows.length < 0.9) {
      const code = failedCode(rows);
      return draft('gemini', 'slow', 'พังเป็นบางครั้ง', `ผ่าน ${good.length} จาก ${rows.length} ครั้ง · ${failureText(code)}`, { code, own: true });
    }
    const timed = good.filter((row) => row.ms !== null);
    const average = timed.reduce((total, row) => total + row.ms!, 0) / (timed.length || 1);
    if (average > 12_000) return draft('gemini', 'slow', 'ตอบช้า', `เฉลี่ย ${seconds(average)}`, { code: 'slow' });
    if (quota && quota.limit > 0 && quota.usedToday >= quota.limit * 0.8) {
      return draft('gemini', 'slow', full ? 'โควตาวันนี้หมด' : 'โควตาใกล้เต็ม', `ใช้ ${quota.usedToday}/${quota.limit}`, { code: full ? 'quota_full' : 'quota_near' });
    }
    const lastAt = rows[0]?.at ?? evidence.news?.lastSummaryAt ?? null;
    if (lastAt === null || now - lastAt > 60 * MINUTE) {
      return draft('gemini', 'none', 'ยังไม่มีข้อมูล', lastAt ? `ใช้ล่าสุด ${agoText(now - lastAt)}` : 'ยังไม่มีการเรียกใช้', { lastAt });
    }
    return draft('gemini', 'ok', 'ปกติ', rows.length ? `ผ่าน ${good.length} จาก ${rows.length} ครั้งล่าสุด` : `สรุปข่าวสำเร็จ ${agoText(now - lastAt)}`, { lastAt });
  }

  function pay(): Draft {
    const facts = evidence.pay;
    if (!facts) return noData('pay', 'อ่านประวัติการชำระเงินไม่ได้');
    const lastAt = facts.lastAt;
    if (facts.deadLetters > 0) {
      return draft('pay', 'down', 'มีรายการที่เข้าไม่ได้', `ค้างถาวร ${facts.deadLetters} รายการ ต้องตรวจที่บิลลิ่ง`, { code: 'dead_letter', own: true, lastAt });
    }
    const forged = rowsOf('pay').filter((row) => row.code === 'invalid_signature' && now - row.at < 10 * MINUTE).length;
    if (forged >= 3) {
      return draft('pay', 'down', 'ตรวจลายเซ็นไม่ผ่าน', `มีคำขอที่ลายเซ็นผิด ${forged} ครั้งใน 10 นาที อาจไม่ได้มาจาก Stripe`, { code: 'invalid_signature', own: true, lastAt });
    }
    if (facts.retrying > 0 || facts.lastFailed) {
      return draft('pay', 'slow', 'กำลังลองใหม่', facts.retrying ? `รอส่งซ้ำ ${facts.retrying} รายการ` : 'รายการล่าสุดไม่ผ่าน', { code: 'retrying', own: true, lastAt });
    }
    if (lastAt === null) return noData('pay', facts.enabled ? 'ยังไม่เคยได้รับ webhook' : 'ยังไม่ได้เปิดรับชำระเงิน');
    return draft('pay', 'ok', 'ปกติ', `webhook ล่าสุดผ่าน ${agoText(now - lastAt)}`, { lastAt });
  }

  function db(): Draft {
    if (!evidence.db.ok) return draft('db', 'down', 'อ่านฐานข้อมูลไม่ได้', 'ข่าว พอร์ต และงานเบื้องหลังจะหยุดตาม', { code: 'db_unreachable', own: true });
    const rows = rowsOf('db');
    if (leading(rows, (row) => row.status === 'failed') >= 2) return failing('db', rows, 'เขียนพังติดกัน');
    if (rows.length >= 3 && rows.slice(0, 3).every((row) => (row.ms ?? 0) > 1_500)) {
      return draft('db', 'slow', 'ตอบช้า', `ครั้งล่าสุด ${seconds(rows[0]!.ms!)}`, { code: 'slow' });
    }
    return draft('db', 'ok', 'ปกติ', evidence.db.ms === null ? 'อ่านได้ตามปกติ' : `อ่านใน ${Math.round(evidence.db.ms)} ms`, { lastAt: now });
  }

  function cron(): Draft {
    const problems: Array<{ level: 'slow' | 'down'; job: OpsJobId; code: string; text: string }> = [];
    const seen = latestJobs(store, evidence);
    for (const run of seen) {
      const rule = OPS_JOB_RULES[run.job];
      if (run.job === 'news' && evidence.news && !evidence.news.enabled) continue;
      const age = now - run.startedAt;
      if (run.status === 'failed') problems.push({ level: 'down', job: run.job, code: run.code ?? 'job_failed', text: `${rule.label}พังรอบล่าสุด` });
      else if (rule.everyMinutes !== null && age > (2 * rule.everyMinutes + 5) * MINUTE) {
        problems.push({ level: 'down', job: run.job, code: 'missed', text: `${rule.label}ขาดไป ${Math.floor((age / MINUTE - 5) / rule.everyMinutes)} รอบ` });
      } else if (rule.everyMinutes !== null && age > (rule.everyMinutes + 5) * MINUTE) {
        problems.push({ level: 'slow', job: run.job, code: 'missed', text: `${rule.label}ขาดไป 1 รอบ` });
      } else if (rule.everyMinutes === null && run.startedAt < lastSnapshotDue(now) && now - lastSnapshotDue(now) > 20 * MINUTE) {
        problems.push({ level: 'slow', job: run.job, code: 'missed', text: `${rule.label}ขาดไป 1 รอบ` });
      } else if (run.status === 'partial') problems.push({
        level: 'slow', job: run.job, code: 'partial', text: `${rule.label}เสร็จบางส่วน${run.code ? ` (${failureText(run.code)})` : ''}`,
      });
    }
    if (!seen.length) return noData('cron', evidence.alertRuns ? 'ยังไม่เคยมีรอบงาน' : 'อ่านประวัติรอบงานไม่ได้');
    const lastAt = Math.max(...seen.map((run) => run.finishedAt));
    const worst = problems.find((problem) => problem.level === 'down') ?? problems[0];
    if (worst) {
      return draft('cron', worst.level, worst.text, problems.length > 1 ? problems.map((problem) => problem.text).join(' · ') : `รอบล่าสุด ${agoText(now - lastAt)}`, {
        code: worst.code, own: worst.code !== 'missed', lastAt,
      });
    }
    return draft('cron', 'ok', 'ปกติ', `วัดได้ ${seen.length} งาน · ล่าสุด ${agoText(now - lastAt)}`, { lastAt });
  }

  function web(): Draft {
    // Browser crashes are counted apart: an extension can cause one.
    const rows = rowsOf('web').filter((row) => !BROWSER_STAGES.has(row.stage));
    const near = windowOf('web', 10, BROWSER_STAGES);
    if (!rows.length && !near.total) return noData('web');
    const rate = near.total ? near.failed / near.total : 0;
    if (near.total >= 20 && rate > 0.05) return failing('web', rows, `พัง ${near.failed} จาก ${near.total} คำขอใน 10 นาที`);
    if (rate >= 0.01) {
      const code = failedCode(rows);
      return draft('web', 'slow', 'มีบางคำขอพัง', `พัง ${near.failed} จาก ${near.total} คำขอใน 10 นาที`, { code, own: true });
    }
    return general('web', rows, near, 0.99, 5_000);
  }

  const drafts = [price(), chart(), options(), news(), gemini(), pay(), db(), cron(), web()];
  const byId = new Map(drafts.map((entry) => [entry.id, entry]));
  const services = OPS_SERVICES.map((id): OpsServiceState => {
    const { own, ...state } = byId.get(id)!;
    if (state.level === 'ok' || state.level === 'none') return { ...state, cause: null, because: null, fix: null, overdue: false };
    const upstream = UPSTREAM[id].map((source) => byId.get(source)!).find((source) => source.level === 'down'
      && (source.lastAt === null || state.lastAt === null || Math.abs(source.lastAt - state.lastAt) < RELATED_WITHIN_MS || !own));
    if (upstream && (!own || (state.code !== null && state.code === upstream.code))) {
      return { ...state, level: 'slow', cause: 'follow', because: upstream.id, fix: null, overdue: false };
    }
    const colour = colourOf(state, {
      rows: rowsOf(id).filter((row) => !BROWSER_STAGES.has(row.stage) && (id !== 'news' || row.stage === 'fetch')),
      open: storeReady ? store.incidents.find((row) => row.service === id && row.closedAt === null) : undefined, now,
    });
    return { ...state, ...colour, cause: 'root', because: state.level === 'down' ? upstream?.id ?? null : null };
  });

  const measured = services.filter((state) => state.level !== 'none').length;
  const roots = services.filter((state) => state.cause === 'root');
  const penalty = roots.reduce((total, state) => total + (state.level === 'down' ? 25 : 10), 0);
  return {
    services,
    measured,
    score: measured < 5 ? null : Math.max(0, 100 - penalty),
    overall: services.some((state) => state.level === 'down') ? 'down'
      : services.some((state) => state.level === 'slow') ? 'slow'
        : measured === 0 ? 'none' : 'ok',
  };
}

/** The newest run of every job that has ever run. The alerts job has its own ledger to fall back on. */
export function latestJobs(store: OpsStoreData, evidence: OpsEvidence): OpsJobRow[] {
  const latest = new Map<OpsJobId, OpsJobRow>();
  if (store.state === 'ready') {
    for (const run of store.jobs) if ((latest.get(run.job)?.startedAt ?? 0) < run.startedAt) latest.set(run.job, run);
  }
  // A run still going has no result yet; the one before it is the evidence.
  const finished = evidence.alertRuns?.find((run) => run.status !== 'running' && run.completedAt !== null);
  if (finished && (latest.get('alerts')?.startedAt ?? 0) < finished.startedAt - MINUTE) {
    latest.set('alerts', {
      job: 'alerts', startedAt: finished.startedAt, finishedAt: finished.completedAt!,
      status: finished.status === 'completed' ? 'ok' : finished.status === 'partial' ? 'partial' : 'failed',
      ms: finished.completedAt! - finished.startedAt, code: null,
    });
  }
  return [...latest.values()];
}

/** The five steps a story goes through, each from its own evidence. */
export function newsSteps(input: { evidence: OpsEvidence; store: OpsStoreData; report: OpsReport }): OpsNewsStep[] {
  const { evidence, store, report } = input;
  const level = (id: OpsServiceId) => report.services.find((state) => state.id === id)!.level;
  const last = (stage: string) => store.state === 'ready'
    ? store.recent.find((row) => row.service === 'news' && row.stage === stage) : undefined;
  const facts = evidence.news;
  // Whether readers were given the list, which is the last step of all.
  const shown = store.state === 'ready' ? store.recent.find((row) => row.service === 'web' && row.stage === 'news-read') : undefined;
  const fromRow = (row: OpsEventRow | undefined): OpsLevel => !row || row.status === 'skipped' ? 'none'
    : row.status === 'failed' ? fixOf(row.service, row.code) && row.code !== 'check_failed' ? 'down' : 'slow'
      : row.status === 'ok' ? 'ok' : 'slow';
  const fetchRow = last('fetch');
  const dedupe = last('dedupe');
  const save = last('save');
  return [
    { id: 'fetch', label: 'ดึงข่าว', level: level('news'), value: fetchRow ? `${fetchRow.meta.fetched ?? 0} ข่าว` : 'ยังไม่มีข้อมูล' },
    { id: 'dedupe', label: 'ตัดซ้ำ', level: fromRow(dedupe), value: dedupe ? `ใหม่ ${dedupe.meta.created ?? 0} · ซ้ำ ${dedupe.meta.repeated ?? 0}` : 'ยังไม่มีข้อมูล' },
    { id: 'summarize', label: 'แปล+สรุป', level: level('gemini'), value: facts ? `รอ ${facts.pending + facts.processing}` : 'ยังไม่มีข้อมูล' },
    {
      id: 'save', label: 'ตรวจและบันทึก', level: save ? fromRow(save) : 'none',
      value: facts ? `ไม่ผ่าน ${facts.failed}` : 'ยังไม่มีข้อมูล',
    },
    {
      id: 'show', label: 'แสดงในแอป', level: shown?.status === 'failed' ? fromRow(shown) : facts && facts.doneToday > 0 ? 'ok' : 'none',
      value: facts ? `24 ชม. ${facts.doneToday} ข่าว` : 'ยังไม่มีข้อมูล',
    },
  ];
}
