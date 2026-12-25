import type { OpsUsageRow } from './usage-view';

/** The nine services the operations centre watches. The order is the drawing order. */
export const OPS_SERVICES = [
  'price', 'chart', 'options', 'news', 'gemini', 'pay', 'db', 'cron', 'web',
] as const;
export type OpsServiceId = typeof OPS_SERVICES[number];

/** Sent by readers' browsers. An extension or a slow phone can cause one, so none decides a colour. */
export const BROWSER_STAGES: ReadonlySet<string> = new Set(['browser', 'page-load']);

/** `empty` is an answer with nothing in it: neither a success nor an error. */
export const OPS_STATUSES = ['ok', 'slow', 'failed', 'empty', 'skipped'] as const;
export type OpsStatus = typeof OPS_STATUSES[number];

export const OPS_JOBS = ['alerts', 'news', 'valuation', 'daily-snapshot'] as const;
export type OpsJobId = typeof OPS_JOBS[number];

/** One minute (or window) of one stage, as counts. */
export interface OpsTally {
  service: OpsServiceId;
  stage: string;
  ok: number;
  slow: number;
  failed: number;
  empty: number;
  skipped: number;
  msTotal: number;
  msCount: number;
}

export interface OpsMinute extends OpsTally {
  /** Unix minute: `Math.floor(ms / 60_000)`. */
  minute: number;
}

export interface OpsEventRow {
  id: number;
  /** Unix milliseconds. */
  at: number;
  service: OpsServiceId;
  stage: string;
  status: OpsStatus;
  ms: number | null;
  code: string | null;
  message: string | null;
  provider: string | null;
  attempts: number | null;
  trace: string | null;
  build: string | null;
  meta: Record<string, number>;
}

export interface OpsJobRow {
  job: OpsJobId;
  startedAt: number;
  finishedAt: number;
  status: 'ok' | 'partial' | 'failed';
  ms: number;
  code: string | null;
}

export interface OpsIncidentRow {
  id: number;
  service: OpsServiceId;
  code: string;
  headline: string;
  level: 'slow' | 'down';
  openedAt: number;
  closedAt: number | null;
  build: string | null;
}

/** Whether the event store can be read, and if not, why. */
export type OpsStoreState = 'ready' | 'missing' | 'unavailable';

export interface OpsStoreData {
  state: OpsStoreState;
  lastId: number;
  events: OpsEventRow[];
  minutes: OpsMinute[];
  /** Newest first, at most 20 a service: the last hour, or three for the news rounds. */
  recent: OpsEventRow[];
  jobs: OpsJobRow[];
  incidents: OpsIncidentRow[];
  aiPausedUntil: number | null;
}

/**
 * What the product's own tables say, with no event store involved. Every part is
 * `null` when it could not be read, which is never treated as healthy.
 */
export interface OpsEvidence {
  db: { ok: boolean; ms: number | null };
  alertRuns: Array<{ status: 'running' | 'completed' | 'partial' | 'failed'; startedAt: number; completedAt: number | null }> | null;
  pay: { enabled: boolean; lastAt: number | null; lastFailed: boolean; retrying: number; deadLetters: number } | null;
  news: {
    enabled: boolean;
    lastSuccessAt: number | null;
    lastStoryAt: number | null;
    lastSummaryAt: number | null;
    /** Waiting and allowed to be summarised now. */
    due: number;
    pending: number;
    processing: number;
    failed: number;
    /** Summarised in the last 24 hours. */
    doneToday: number;
  } | null;
  gemini: {
    usedToday: number; limit: number; tokensIn: number; tokensOut: number;
    /** Per-stock summaries, which have an allowance of their own. */
    briefsToday?: number; briefsLimit?: number;
  } | null;
  /** Requests sent to outside services today. */
  usage: OpsUsageRow[] | null;
}

/**
 * `ok` green: works. `slow` yellow: not right, and waiting is enough. `down` red:
 * waiting is not enough, somebody has to fix it. `none` grey: no data yet, closed
 * or switched off, which is neither healthy nor broken. See `colour.ts`.
 */
export type OpsLevel = 'ok' | 'slow' | 'down' | 'none';

/** Where a person has to go to put a red one right. */
export type OpsFix = 'code' | 'key' | 'db' | 'billing' | 'timer';

export interface OpsServiceState {
  id: OpsServiceId;
  level: OpsLevel;
  /** `follow`: nothing of its own failed; something upstream did. */
  cause: 'root' | 'follow' | null;
  /** The upstream service, for a follower or a possibly related root cause. */
  because: OpsServiceId | null;
  headline: string;
  detail: string;
  code: string | null;
  lastAt: number | null;
  /** Set on a red one, and only there. */
  fix: OpsFix | null;
  /** When it works again, where that is known. */
  backAt: number | null;
  /** Red because it was meant to clear by itself and has not. */
  overdue: boolean;
}

export interface OpsReport {
  services: OpsServiceState[];
  overall: OpsLevel;
  measured: number;
  /** Null while fewer than five services have been measured. */
  score: number | null;
}

export type OpsNewsStepId = 'fetch' | 'dedupe' | 'summarize' | 'save' | 'show';
export interface OpsNewsStep {
  id: OpsNewsStepId;
  label: string;
  level: OpsLevel;
  value: string;
}
