import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/src/types/database';
import { readOpsEvidence } from './evidence';
import { evaluateOps, latestJobs, newsSteps } from './health';
import { readOpsStore } from './store';
import { OPS_SERVICES } from './types';
import type {
  OpsEventRow, OpsEvidence, OpsIncidentRow, OpsJobRow, OpsMinute, OpsNewsStep, OpsReport, OpsServiceId, OpsStoreState,
} from './types';

export interface OpsName { name: string; short: string; provider: string }
/** Sent with the data, so no supplier's name is in a script a reader could load. */
const PROVIDERS: Readonly<Record<OpsServiceId, string>> = {
  price: 'Polygon · สำรอง Yahoo', chart: 'Yahoo', options: 'Alpaca', news: 'Alpaca News', gemini: 'Google Gemini',
  pay: 'Stripe', db: 'Supabase', cron: 'Supabase cron · Vercel cron', web: 'Vercel',
};
const LABELS: Readonly<Record<OpsServiceId, readonly [name: string, short: string]>> = {
  price: ['ราคาหุ้น', 'ราคา'], chart: ['กราฟ', 'กราฟ'], options: ['ออปชัน+ภาพตลาด', 'ออปชัน'], news: ['แหล่งข่าว', 'ข่าว'],
  gemini: ['Gemini', 'Gemini'], pay: ['การชำระเงิน', 'ชำระเงิน'], db: ['ฐานข้อมูล', 'ฐานข้อมูล'], cron: ['งานตั้งเวลา', 'ตั้งเวลา'], web: ['หน้าเว็บ', 'เว็บ'],
};
const NAMES = Object.fromEntries(OPS_SERVICES.map((id) => [id, {
  name: LABELS[id][0], short: LABELS[id][1], provider: PROVIDERS[id],
}])) as Record<OpsServiceId, OpsName>;

export interface OpsLiveView {
  at: number;
  store: OpsStoreState;
  report: OpsReport;
  names: Readonly<Record<OpsServiceId, OpsName>>;
  lastId: number;
  events: OpsEventRow[];
  minutes: OpsMinute[];
  jobs: OpsJobRow[];
  incidents: OpsIncidentRow[];
  news: { steps: OpsNewsStep[]; facts: OpsEvidence['news'] };
  quota: (NonNullable<OpsEvidence['gemini']> & { fullAt: number | null }) | null;
  usage: OpsEvidence['usage'];
  aiPausedUntil: number | null;
  webhookAt: number | null;
  deploy: { build: string | null; at: number | null };
}

/** The product's own tables do not change in five seconds; one read serves every open tab. */
const EVIDENCE_FRESH_MS = 15_000;
let held: { at: number; evidence: Promise<OpsEvidence> } | null = null;
export function sharedEvidence(now = Date.now()): Promise<OpsEvidence> {
  if (!held || now - held.at > EVIDENCE_FRESH_MS) held = { at: now, evidence: readOpsEvidence({ now }) };
  return held.evidence;
}
export function forgetEvidence(): void { held = null; }

/** When today's allowance runs out at today's pace; null when it will last until it refills. */
export function quotaFullAt(used: number, limit: number, now: number): number | null {
  const dayStart = Math.floor(now / 86_400_000) * 86_400_000;
  const elapsed = now - dayStart;
  if (used <= 0 || limit <= 0 || used >= limit || elapsed < 30 * 60_000) return null;
  const at = dayStart + elapsed * limit / used;
  return at < dayStart + 86_400_000 ? Math.round(at) : null;
}

function deployment(): OpsLiveView['deploy'] {
  const build = /^[0-9a-f]{7,40}$/i.exec(process.env.PORTKHEAW_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? '')?.[0].slice(0, 7) ?? null;
  const at = Date.parse(process.env.PORTKHEAW_BUILD_TIME ?? '');
  return { build, at: Number.isFinite(at) ? at : null };
}

/** Everything one look at the screen needs. The caller has already settled who is asking. */
export async function loadOpsLive(client: SupabaseClient<Database>, after: number | null): Promise<OpsLiveView> {
  const now = Date.now();
  const [evidence, store] = await Promise.all([sharedEvidence(now), readOpsStore({ client, as: 'operator', after })]);
  const report = evaluateOps({ evidence, store, now });
  return {
    at: now, store: store.state, report, names: NAMES, lastId: store.lastId,
    events: store.events, minutes: store.minutes,
    jobs: mergeJobs(store.jobs, latestJobs(store, evidence)),
    incidents: store.incidents,
    news: { steps: newsSteps({ evidence, store, report }), facts: evidence.news },
    quota: evidence.gemini && { ...evidence.gemini, fullAt: quotaFullAt(evidence.gemini.usedToday, evidence.gemini.limit, now) },
    usage: evidence.usage,
    aiPausedUntil: store.aiPausedUntil, webhookAt: evidence.pay?.lastAt ?? null, deploy: deployment(),
  };
}

function mergeJobs(rows: OpsJobRow[], latest: OpsJobRow[]): OpsJobRow[] {
  const known = new Set(rows.map((row) => `${row.job}:${row.startedAt}`));
  return [...latest.filter((row) => !known.has(`${row.job}:${row.startedAt}`)), ...rows].sort((a, b) => b.startedAt - a.startedAt);
}
