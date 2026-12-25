import { describe, expect, it } from 'vitest';
import { emptyStore, eventRow, healthyEvidence, HOLIDAY_AT, MIN, minuteRow, OPEN_AT } from './fixtures';
import { evaluateOps, lastSnapshotDue, newsHoursActive, newsSteps } from './health';
import type { OpsEvidence, OpsServiceId, OpsStoreData } from './types';

const run = (id: OpsServiceId, evidence: Partial<OpsEvidence> = {}, store: Partial<OpsStoreData> = {}, now = OPEN_AT) =>
  evaluateOps({ evidence: healthyEvidence(now, evidence), store: emptyStore(store), now })
    .services.find((state) => state.id === id)!;
const rounds = (status: 'empty' | 'failed' | 'ok', count: number, now = OPEN_AT, code: string | null = null) =>
  Array.from({ length: count }, (_, index) => eventRow('news', status, now - (5 + index * 15) * MIN, { stage: 'fetch', code }));

describe('nothing observed is never healthy', () => {
  it('says there is no data for what was not measured, and gives no score', () => {
    const now = OPEN_AT;
    const report = evaluateOps({
      evidence: { db: { ok: true, ms: 20 }, alertRuns: null, pay: null, news: null, gemini: null, usage: null },
      store: emptyStore({ state: 'missing' }), now,
    });
    const levels = Object.fromEntries(report.services.map((state) => [state.id, state.level]));
    expect(levels).toEqual({
      price: 'none', chart: 'none', options: 'none', news: 'none', gemini: 'none', pay: 'none', cron: 'none', web: 'none', db: 'ok',
    });
    expect(report.services.find((state) => state.id === 'price')!.headline).toBe('ยังไม่มีข้อมูล');
    expect(report.measured).toBe(1);
    expect(report.score).toBeNull();
  });

  it('ignores rows from a store that could not be read', () => {
    expect(run('price', {}, { state: 'unavailable', minutes: [minuteRow('price', OPEN_AT, { ok: 50 })] }).level).toBe('none');
  });
});

describe('prices', () => {
  it('is healthy on successes', () => {
    expect(run('price', {}, {
      minutes: [minuteRow('price', OPEN_AT, { ok: 20, msTotal: 4_000, msCount: 20 })], recent: [eventRow('price', 'ok', OPEN_AT)],
    }).level).toBe('ok');
  });
  it('is down when half of at least five calls failed', () => {
    const of = (code: string) => run('price', {}, {
      minutes: [minuteRow('price', OPEN_AT, { ok: 2, failed: 4 })], recent: [eventRow('price', 'failed', OPEN_AT, { code })],
    });
    expect(of('internal-error')).toMatchObject({ level: 'down', cause: 'root', code: 'internal-error', fix: 'code' });
    expect(of('timeout')).toMatchObject({ level: 'slow', cause: 'root', code: 'timeout', fix: null, detail: 'พัง 4 จาก 6 ครั้งใน 5 นาที' });
  });
  it('is slow when the average answer takes over three seconds', () => {
    expect(run('price', {}, {
      minutes: [minuteRow('price', OPEN_AT, { ok: 10, msTotal: 45_000, msCount: 10 })], recent: [eventRow('price', 'slow', OPEN_AT)],
    })).toMatchObject({ level: 'slow', headline: 'ตอบช้า' });
  });
  it('says the market is closed instead of raising an alarm on a holiday', () => {
    expect(run('price', {}, {}, HOLIDAY_AT)).toMatchObject({ level: 'none', headline: 'ตลาดปิด' });
  });
  it('needs three passes in a row before it is green again', () => {
    const history = (passes: number) => [
      ...Array.from({ length: passes }, (_, index) => eventRow('price', 'ok', OPEN_AT - index)),
      ...Array.from({ length: 3 }, (_, index) => eventRow('price', 'failed', OPEN_AT - 20 * MIN - index)),
    ];
    expect(run('price', {}, { recent: history(2) })).toMatchObject({ level: 'slow', code: 'recovering' });
    expect(run('price', {}, { recent: history(3) }).level).toBe('ok');
  });
});

describe('news that answers 200 with nothing', () => {
  it('turns slow after two empty rounds and down after four, in news hours', () => {
    expect(run('news', {}, { recent: rounds('empty', 1) }).level).toBe('ok');
    expect(run('news', {}, { recent: rounds('empty', 2) })).toMatchObject({ level: 'slow', headline: 'ตอบมาแต่ไม่มีข่าว' });
    expect(run('news', {}, { recent: rounds('empty', 4) })).toMatchObject({ level: 'down', code: 'empty' });
  });
  it('stays calm about the same silence on a market holiday', () => {
    expect(newsHoursActive(HOLIDAY_AT)).toBe(false);
    expect(run('news', {}, { recent: rounds('empty', 4, HOLIDAY_AT) }, HOLIDAY_AT)).toMatchObject({ level: 'ok', headline: 'ปกติ (ช่วงข่าวน้อย)' });
  });
  it('sees it without the event store, from the age of the newest story', () => {
    const news = { ...healthyEvidence(OPEN_AT).news!, lastStoryAt: OPEN_AT - 5 * 60 * MIN };
    expect(run('news', { news }, { state: 'missing' })).toMatchObject({ level: 'slow', code: 'empty' });
  });
  it('is down after two failed rounds, and names the reason', () => {
    expect(run('news', {}, { recent: rounds('failed', 2, OPEN_AT, 'NEWS_PROVIDER_INVALID_KEY') }))
      .toMatchObject({ level: 'down', headline: 'กุญแจแหล่งข่าวใช้ไม่ได้' });
  });
});

describe('Gemini', () => {
  const full = { usedToday: 200, limit: 200, tokensIn: 0, tokensOut: 0 };
  it('waits, and says until when, once the allowance is spent and stories are waiting', () => {
    const news = { ...healthyEvidence(OPEN_AT).news!, due: 12, pending: 12 };
    expect(run('gemini', { gemini: full, news })).toMatchObject({
      level: 'slow', fix: null, code: 'quota_full', headline: 'โควตาวันนี้เต็ม', backAt: Date.parse('2026-12-17T00:00:00Z'),
    });
  });
  it('is only a warning when the allowance is spent and nothing waits', () => {
    expect(run('gemini', { gemini: full })).toMatchObject({ level: 'slow', headline: 'โควตาวันนี้หมด' });
  });
  it('sees three failures in a row and repeated 429s, and is red only for what waiting cannot mend', () => {
    const three = (code: string) => run('gemini', {}, { recent: Array.from({ length: 3 }, (_, index) => eventRow('gemini', 'failed', OPEN_AT - index, { code })) });
    expect(three('http_403')).toMatchObject({ level: 'down', fix: 'key', detail: 'พังติดกันหลายครั้ง ข่าวจะค้างรอสรุป' });
    expect(three('model-unavailable')).toMatchObject({ level: 'down', fix: 'code' });
    expect(three('timeout')).toMatchObject({ level: 'slow', fix: null, detail: 'พังติดกันหลายครั้ง ข่าวจะค้างรอสรุป' });
    const limited = [eventRow('gemini', 'failed', OPEN_AT, { code: 'http_429' }), eventRow('gemini', 'ok', OPEN_AT - 1), eventRow('gemini', 'failed', OPEN_AT - 2, { code: 'http_429' })];
    expect(run('gemini', {}, { recent: limited })).toMatchObject({ level: 'slow', headline: 'เรียกถี่เกินที่ให้ใช้', backAt: null });
  });
  it('is not measured while an operator has paused it', () => {
    expect(run('gemini', {}, { aiPausedUntil: OPEN_AT + MIN })).toMatchObject({ level: 'none', code: 'paused' });
    expect(run('gemini', {}, { aiPausedUntil: OPEN_AT - MIN }).level).toBe('ok');
  });
});

describe('payments', () => {
  const pay = healthyEvidence(OPEN_AT).pay!;
  it('needs a delivered webhook to be green', () => {
    expect(run('pay').level).toBe('ok');
    expect(run('pay', { pay: { ...pay, lastAt: null } }).level).toBe('none');
  });
  it('is down on a dead letter and slow on a retry', () => {
    expect(run('pay', { pay: { ...pay, deadLetters: 1 } }).level).toBe('down');
    expect(run('pay', { pay: { ...pay, retrying: 2 } }).level).toBe('slow');
  });
  it('does not blame the provider for forged signatures', () => {
    const recent = Array.from({ length: 3 }, (_, index) => eventRow('pay', 'failed', OPEN_AT - index, { code: 'invalid_signature' }));
    expect(run('pay', {}, { recent }).detail).toContain('อาจไม่ได้มาจาก');
  });
});

describe('scheduled jobs', () => {
  const alerts = (status: 'completed' | 'failed' | 'partial', minutes: number) =>
    ({ alertRuns: [{ status, startedAt: OPEN_AT - minutes * MIN, completedAt: OPEN_AT - minutes * MIN + 1_000 }] });
  it('is down when the latest run failed, although it ended on time', () => {
    expect(run('cron', alerts('failed', 3)).level).toBe('down');
  });
  it('counts missed rounds', () => {
    expect(run('cron', alerts('completed', 10)).level).toBe('ok');
    expect(run('cron', alerts('completed', 25)).level).toBe('slow');
    expect(run('cron', alerts('completed', 50)).level).toBe('down');
    expect(run('cron', alerts('partial', 5)).level).toBe('slow');
  });
  it('judges a finished run while the next one is still going', () => {
    expect(run('cron', { alertRuns: [
      { status: 'running', startedAt: OPEN_AT, completedAt: null },
      { status: 'completed', startedAt: OPEN_AT - 15 * MIN, completedAt: OPEN_AT - 14 * MIN },
    ] }).level).toBe('ok');
  });
  it('expects the daily capture on weekdays only', () => {
    expect(new Date(lastSnapshotDue(Date.parse('2026-12-20T12:00:00Z'))).toISOString()).toBe('2026-12-18T21:10:00.000Z');
  });
});

describe('cause and consequence', () => {
  it('blames one root when the database is gone', () => {
    const report = evaluateOps({
      evidence: {
        db: { ok: false, ms: null }, alertRuns: [{ status: 'completed', startedAt: OPEN_AT - 60 * MIN, completedAt: OPEN_AT - 59 * MIN }],
        pay: null, news: null, gemini: null, usage: null,
      },
      store: emptyStore({ state: 'unavailable' }), now: OPEN_AT,
    });
    const of = (id: OpsServiceId) => report.services.find((state) => state.id === id)!;
    expect(of('db')).toMatchObject({ level: 'down', cause: 'root' });
    expect(of('cron')).toMatchObject({ level: 'slow', cause: 'follow', because: 'db' });
    expect(report.overall).toBe('down');
  });
  it('charges 25 for a root failure, 10 for a slow one and nothing for a follower', () => {
    const report = evaluateOps({
      evidence: healthyEvidence(OPEN_AT, { pay: { enabled: true, lastAt: OPEN_AT, lastFailed: false, retrying: 1, deadLetters: 0 }, alertRuns: [{ status: 'failed', startedAt: OPEN_AT, completedAt: OPEN_AT }] }),
      store: emptyStore(), now: OPEN_AT,
    });
    expect(report.measured).toBe(5);
    expect(report.score).toBe(65);
  });
});

describe('web', () => {
  it('is never coloured by how fast pages opened on readers’ phones', () => {
    const recent = [eventRow('web', 'slow', OPEN_AT, { stage: 'page-load', ms: 9_000 })];
    expect(run('web', {}, { recent, minutes: [minuteRow('web', OPEN_AT, { stage: 'page-load', slow: 9, msTotal: 81_000, msCount: 9 })] }).level).toBe('none');
  });
  it('shows the last news step broken when readers could not be given the list', () => {
    const evidence = healthyEvidence(OPEN_AT);
    const step = (status: 'ok' | 'failed', code: string | null = null) => {
      const store = emptyStore({ recent: [eventRow('web', status, OPEN_AT, { stage: 'news-read', code })] });
      return newsSteps({ evidence, store, report: evaluateOps({ evidence, store, now: OPEN_AT }) }).at(-1)!.level;
    };
    expect([step('ok'), step('failed', 'http_500'), step('failed', 'news_unreadable')]).toEqual(['ok', 'down', 'slow']);
  });
  it('needs twenty requests before it is called down', () => {
    const recent = [eventRow('web', 'failed', OPEN_AT, { code: 'http_500' })];
    expect(run('web', {}, { recent, minutes: [minuteRow('web', OPEN_AT, { ok: 3, failed: 1 })] }).level).toBe('slow');
    expect(run('web', {}, { recent, minutes: [minuteRow('web', OPEN_AT, { ok: 18, failed: 2 })] }).level).toBe('down');
  });
  it('does not call the site down over browser crashes', () => {
    expect(run('web', {}, { minutes: [minuteRow('web', OPEN_AT, { stage: 'browser', failed: 40 })] }).level).toBe('none');
  });
});

it('describes the five news steps from evidence', () => {
  const evidence = healthyEvidence(OPEN_AT);
  const store = emptyStore({ recent: [eventRow('news', 'ok', OPEN_AT, { stage: 'fetch', meta: { fetched: 9 } })] });
  const steps = newsSteps({ evidence, store, report: evaluateOps({ evidence, store, now: OPEN_AT }) });
  expect(steps.map((step) => step.id)).toEqual(['fetch', 'dedupe', 'summarize', 'save', 'show']);
  expect(steps[0]).toMatchObject({ level: 'ok', value: '9 ข่าว' });
  expect(steps[1]).toMatchObject({ level: 'none', value: 'ยังไม่มีข้อมูล' });
});

describe('nothing passing at all', () => {
  it('is called failing after three failures in a row, even with too few calls to call it a rate', () => {
    const rows = [1, 2, 3].map((minute) => eventRow('chart', 'failed', OPEN_AT - minute * MIN, { code: 'invalid-provider-response' }));
    const store = emptyStore({ recent: rows, minutes: rows.map((row) => minuteRow('chart', row.at, { failed: 1 })) });
    const chart = evaluateOps({ evidence: healthyEvidence(OPEN_AT), store, now: OPEN_AT }).services.find((state) => state.id === 'chart');
    expect(chart).toMatchObject({ level: 'down', cause: 'root', headline: 'ผู้ให้บริการส่งข้อมูลผิดรูปแบบ', fix: 'code' });
  });
});
