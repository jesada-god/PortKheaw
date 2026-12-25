import type { OpsEventRow, OpsEvidence, OpsMinute, OpsServiceId, OpsStatus, OpsStoreData } from './types';

/** Test builders only. Nothing in the app imports this file. */

/** Wednesday 2026-12-16, 11:00 in New York: market open, news hours. */
export const OPEN_AT = Date.parse('2026-12-16T16:00:00Z');
/** Christmas Day 2026, 11:00 in New York: a weekday the exchange is shut. */
export const HOLIDAY_AT = Date.parse('2026-12-25T16:00:00Z');
export const MIN = 60_000;

export function healthyEvidence(now: number, overrides: Partial<OpsEvidence> = {}): OpsEvidence {
  return {
    db: { ok: true, ms: 40 },
    alertRuns: [{ status: 'completed', startedAt: now - 4 * MIN, completedAt: now - 3 * MIN }],
    pay: { enabled: true, lastAt: now - 60 * MIN, lastFailed: false, retrying: 0, deadLetters: 0 },
    news: {
      enabled: true, lastSuccessAt: now - 5 * MIN, lastStoryAt: now - 10 * MIN, lastSummaryAt: now - 5 * MIN,
      due: 0, pending: 0, processing: 0, failed: 0, doneToday: 40,
    },
    gemini: { usedToday: 50, limit: 200, tokensIn: 1_000, tokensOut: 500 },
    usage: [],
    ...overrides,
  };
}

export const emptyStore = (overrides: Partial<OpsStoreData> = {}): OpsStoreData => ({
  state: 'ready', lastId: 0, events: [], minutes: [], recent: [], jobs: [], incidents: [], aiPausedUntil: null, ...overrides,
});

let nextId = 1;
export function eventRow(service: OpsServiceId, status: OpsStatus, at: number, overrides: Partial<OpsEventRow> = {}): OpsEventRow {
  return {
    id: nextId++, at, service, stage: 'quote', status, ms: 200, code: status === 'failed' ? 'timeout' : null,
    message: null, provider: null, attempts: 1, trace: null, build: null, meta: {}, ...overrides,
  };
}

export function minuteRow(service: OpsServiceId, at: number, counts: Partial<OpsMinute> = {}): OpsMinute {
  return {
    service, stage: 'quote', minute: Math.floor(at / MIN), ok: 0, slow: 0, failed: 0, empty: 0, skipped: 0,
    msTotal: 0, msCount: 0, ...counts,
  };
}
