import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eventRow, healthyEvidence, emptyStore, MIN, minuteRow, OPEN_AT } from './fixtures';
import { evaluateOps } from './health';
import type { OpsLiveView } from './live';
import type { OpsStoreData } from './types';
import { eventText, failuresByService, hasLight, lastMinutes, lightOk, lightPath, mergeOpsView, minuteRing, minuteSeries, opsTotals } from './view';

const view = (store: Partial<OpsStoreData> = {}, at = OPEN_AT): OpsLiveView => {
  const data = emptyStore(store);
  return {
    at, store: data.state, report: evaluateOps({ evidence: healthyEvidence(at), store: data, now: at }), names: {} as never,
    lastId: data.lastId, events: data.events, minutes: data.minutes, jobs: [], incidents: [], news: { steps: [], facts: null },
    quota: null, usage: null, aiPausedUntil: null, webhookAt: null, deploy: { build: null, at: null },
  };
};

describe('following along', () => {
  it('adds the new, replaces a minute that grew, and drops what is over an hour old', () => {
    const old = eventRow('price', 'ok', OPEN_AT - 59 * MIN);
    const seen = eventRow('price', 'ok', OPEN_AT);
    const held = view({ events: [old, seen], minutes: [minuteRow('price', OPEN_AT, { ok: 1 }), minuteRow('price', OPEN_AT - 59 * MIN, { ok: 9 })] });
    const fresh = eventRow('chart', 'failed', OPEN_AT + 2 * MIN);
    const merged = mergeOpsView(held, view({ events: [seen, fresh], minutes: [minuteRow('price', OPEN_AT, { ok: 5 })] }, OPEN_AT + 2 * MIN), true);
    expect(merged.events.map((row) => row.id)).toEqual([seen.id, fresh.id]);
    expect(merged.minutes).toHaveLength(1);
    expect(merged.minutes[0]!.ok).toBe(5);
  });
  it('keeps no old count beside a store that stopped answering', () => {
    const held = view({ minutes: [minuteRow('price', OPEN_AT, { ok: 1 })] });
    expect(mergeOpsView(held, view({ state: 'unavailable' }), true).minutes).toEqual([]);
  });
});

describe('counts', () => {
  const now = view({ minutes: [
    minuteRow('price', OPEN_AT, { ok: 3, failed: 1, skipped: 7, msTotal: 400, msCount: 4 }),
    minuteRow('chart', OPEN_AT - 10 * MIN, { slow: 2 }), minuteRow('news', OPEN_AT - 20 * MIN, { skipped: 1 }),
  ] });
  it('leaves skipped work out, and has no average without a timing', () => {
    expect(opsTotals(lastMinutes(now, 5))).toEqual({ total: 4, passed: 3, failed: 1, averageMs: 100 });
    expect(opsTotals([])).toEqual({ total: 0, passed: 0, failed: 0, averageMs: null });
  });
  it('leaves a minute with no call empty instead of green', () => {
    const ring = minuteRing(now);
    const at = Math.floor(OPEN_AT / MIN) % 60;
    expect([ring[at], ring[(at + 50) % 60], ring[(at + 40) % 60]]).toEqual(['down', 'slow', 'none']);
    expect(minuteSeries(now, 'price').at(-1)).toMatchObject({ ms: 100, failed: 1 });
    expect(minuteSeries(now, 'price')[0]).toMatchObject({ ms: null, total: 0 });
    expect(failuresByService(now)).toEqual([{ id: 'price', count: 1 }]);
  });
});

describe('a light', () => {
  it('goes the way the work went, and comes back when it was refused', () => {
    expect(lightPath({ service: 'price', stage: 'quote', status: 'ok' })).toEqual(['price', 'core', 'web']);
    expect(lightPath({ service: 'news', stage: 'fetch', status: 'empty' })).toEqual(['news', 'core', 'gemini']);
    expect(lightPath({ service: 'cron', stage: 'alerts', status: 'ok' })).toEqual(['cron', 'core', 'price']);
    expect(lightPath({ service: 'gemini', stage: 'news-summary', status: 'failed' })).toEqual(['core', 'gemini', 'core']);
  });
  it('is red for a failure, and for an empty answer only while empty is the fault', () => {
    const well = view().report.services;
    expect(lightOk({ service: 'news', status: 'empty' }, well)).toBe(true);
    expect(lightOk({ service: 'news', status: 'empty' }, well.map((state) => ({ ...state, level: 'down' as const })))).toBe(false);
    expect(lightOk({ service: 'price', status: 'failed' }, well)).toBe(false);
    expect(hasLight({ status: 'skipped' })).toBe(false);
  });
});

it('says what happened in words', () => {
  expect(eventText(eventRow('news', 'empty', OPEN_AT, { stage: 'fetch', ms: 1_240, meta: { fetched: 0 } }))).toBe('ดึงข่าว · ตอบมาแต่ไม่มีข้อมูล · 0 ข่าว · 1.2 วิ');
  expect(eventText(eventRow('gemini', 'failed', OPEN_AT, { stage: 'news-summary', code: 'http_429', ms: null }))).toBe('แปลและสรุปข่าว · ไม่ผ่าน: เรียกถี่เกินที่ให้ใช้');
});

it('names no supplier in a file the browser loads', () => {
  for (const file of ['view.ts', 'failure-text.ts']) {
    expect(readFileSync(`src/lib/ops/${file}`, 'utf8')).not.toMatch(/polygon|yahoo|alpaca|stripe|supabase|vercel|google/i);
  }
});
