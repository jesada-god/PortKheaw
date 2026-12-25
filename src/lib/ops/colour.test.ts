import { describe, expect, it } from 'vitest';
import { colourOf, fixOf, nextQuotaDay } from './colour';
import { emptyStore, eventRow, healthyEvidence, MIN, OPEN_AT } from './fixtures';
import { evaluateOps } from './health';
import { FAILURE_TEXT } from './failure-text';
import type { OpsEventRow, OpsIncidentRow, OpsLevel, OpsServiceId } from './types';

const HOUR = 60 * MIN;
const open = (service: OpsServiceId, ago: number): OpsIncidentRow => ({
  id: 1, service, code: 'timeout', headline: 'x', level: 'down', openedAt: OPEN_AT - ago, closedAt: null, build: null,
});
const colour = (id: OpsServiceId, level: OpsLevel, code: string | null, input: { rows?: OpsEventRow[]; ago?: number; lastAt?: number } = {}) =>
  colourOf({ id, level, code, lastAt: input.lastAt ?? OPEN_AT }, { rows: input.rows ?? [], open: input.ago === undefined ? undefined : open(id, input.ago), now: OPEN_AT });
const fails = (service: OpsServiceId, code: string, count: number, meta = {}) =>
  Array.from({ length: count }, (_, index) => eventRow(service, 'failed', OPEN_AT - index * MIN, { code, meta }));

describe('where a person has to go', () => {
  it.each([
    ['options', 'http_403', 'key'], ['chart', 'provider-not-configured', 'key'], ['news', 'NEWS_PROVIDER_INVALID_KEY', 'key'],
    ['db', 'db_unreachable', 'db'], ['pay', 'dead_letter', 'billing'], ['cron', 'missed', 'timer'], ['cron', 'job_threw', 'code'],
    ['web', 'http_500', 'code'], ['news', 'empty', 'code'], ['price', 'something-new', 'code'], ['web', null, 'code'],
    ['gemini', 'http_500', null], ['price', 'timeout', null], ['options', 'http_429', null], ['web', 'http_503', null],
  ] as const)('%s %s: %s', (service, code, place) => { expect(fixOf(service, code)).toBe(place); });
  it('has words for every code it knows', () => {
    for (const code of ['request_failed', 'internal-error', 'job_threw', 'step_failed', 'http_500', 'http_503']) expect(FAILURE_TEXT[code]).toBeTruthy();
  });
});

describe('when it comes back', () => {
  it('is the time the supplier gave, counted from the refusal', () => {
    const rows = fails('options', 'http_429', 1, { retryAfter: 600 });
    expect(colour('options', 'down', 'http_429', { rows })).toEqual({ level: 'slow', fix: null, backAt: OPEN_AT + 600_000, overdue: false });
  });
  it('is not guessed: without a word from them, or once that time has passed, it is unknown', () => {
    expect(colour('options', 'down', 'http_429', { rows: fails('options', 'http_429', 2) }).backAt).toBeNull();
    const old = [eventRow('options', 'failed', OPEN_AT - 20 * MIN, { code: 'http_429', meta: { retryAfter: 60 } })];
    expect(colour('options', 'down', 'http_429', { rows: old }).backAt).toBeNull();
  });
  it('is 07:00 in Bangkok for our own daily allowance, on either side of midnight', () => {
    expect(new Date(nextQuotaDay(Date.parse('2026-12-16T23:59:00Z'))).toISOString()).toBe('2026-12-17T00:00:00.000Z');
    expect(new Date(nextQuotaDay(Date.parse('2026-12-17T00:00:00Z'))).toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });
});

describe('waiting that has not been enough', () => {
  it('turns an outage red after half an hour', () => {
    const rows = fails('chart', 'timeout', 5);
    expect(colour('chart', 'down', 'timeout', { rows, ago: 29 * MIN })).toMatchObject({ level: 'slow', overdue: false });
    expect(colour('chart', 'down', 'timeout', { rows, ago: 30 * MIN })).toMatchObject({ level: 'down', fix: 'code', overdue: true });
    expect(colour('db', 'down', 'store_timeout', { rows: fails('db', 'store_timeout', 5), ago: HOUR })).toMatchObject({ level: 'down', fix: 'db' });
  });
  it('does not blame an old incident for a new fault when calls have just been passing', () => {
    const rows = [...fails('gemini', 'timeout', 3), ...[4, 5, 6].map((ago) => eventRow('gemini', 'ok', OPEN_AT - ago * MIN))];
    expect(colour('gemini', 'down', 'timeout', { rows, ago: 9 * HOUR }).level).toBe('slow');
    // The web is many routes at once; the ones that pass do not excuse the ones that do not.
    expect(colour('web', 'down', 'timeout', { rows, ago: HOUR }).level).toBe('down');
  });
  it('gives an allowance its whole day, and never hurries one with a known time', () => {
    const rows = fails('options', 'http_429', 4);
    expect(colour('options', 'down', 'http_429', { rows, ago: 25 * HOUR }).level).toBe('slow');
    expect(colour('options', 'down', 'http_429', { rows, ago: 26 * HOUR })).toMatchObject({ level: 'down', overdue: true });
    expect(colour('options', 'down', 'http_429', { rows: fails('options', 'http_429', 1, { retryAfter: 60 }), ago: 40 * HOUR }).level).toBe('slow');
    expect(colour('gemini', 'slow', 'quota_near', { ago: 40 * HOUR }).level).toBe('slow');
  });
  it('asks for a look at what has been slow for a day', () => {
    expect(colour('chart', 'slow', 'slow', { ago: 23 * HOUR }).level).toBe('slow');
    expect(colour('chart', 'slow', 'slow', { ago: 24 * HOUR })).toMatchObject({ level: 'down', fix: 'code', overdue: true });
  });
  it('sends an operator to the timer when no news round came for two hours', () => {
    expect(colour('news', 'slow', 'late', { lastAt: OPEN_AT - 119 * MIN }).level).toBe('slow');
    expect(colour('news', 'slow', 'late', { lastAt: OPEN_AT - 121 * MIN })).toMatchObject({ level: 'down', fix: 'timer' });
  });
});

describe('a refusal now and then', () => {
  it('is red the third time, and not after three passes', () => {
    const refused = (count: number) => fails('price', 'provider-unauthorized', count);
    expect(colour('price', 'slow', 'provider-unauthorized', { rows: refused(2) }).level).toBe('slow');
    expect(colour('price', 'slow', 'provider-unauthorized', { rows: refused(3) })).toMatchObject({ level: 'down', fix: 'key' });
    const mended = [1, 2, 3].map((ago) => eventRow('price', 'ok', OPEN_AT - ago));
    expect(colour('price', 'slow', 'provider-unauthorized', { rows: [...mended, ...refused(3)] }).level).toBe('slow');
  });
});

describe('in the whole report', () => {
  const of = (id: OpsServiceId, recent: OpsEventRow[], incidents: OpsIncidentRow[] = []) =>
    evaluateOps({ evidence: healthyEvidence(OPEN_AT), store: emptyStore({ recent, incidents }), now: OPEN_AT }).services.find((state) => state.id === id)!;
  it('names what led to it, not that we stopped asking', () => {
    expect(of('chart', [eventRow('chart', 'failed', OPEN_AT, { code: 'circuit_open' }), ...fails('chart', 'provider-unauthorized', 3)]))
      .toMatchObject({ level: 'down', code: 'provider-unauthorized', fix: 'key' });
  });
  it('gives a place to every red one and to no other', () => {
    const report = evaluateOps({
      evidence: { ...healthyEvidence(OPEN_AT), db: { ok: false, ms: null }, alertRuns: null, pay: null, news: null, gemini: null },
      store: emptyStore({ recent: [...fails('chart', 'timeout', 3), ...fails('options', 'http_403', 1)] }), now: OPEN_AT,
    });
    expect(report.services.filter((state) => state.level === 'down').map((state) => [state.id, state.fix])).toEqual([['options', 'key'], ['db', 'db']]);
    expect(report.services.every((state) => (state.fix !== null) === (state.level === 'down'))).toBe(true);
  });
  it('is yellow overall while all that is wrong will pass', () => {
    const report = evaluateOps({ evidence: healthyEvidence(OPEN_AT), store: emptyStore({ recent: fails('chart', 'timeout', 3) }), now: OPEN_AT });
    expect(report.overall).toBe('slow');
  });
});
