import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { backAtText, reportText, untilText, waitText } from './fix';
import { emptyStore, eventRow, healthyEvidence, MIN, OPEN_AT } from './fixtures';
import { evaluateOps } from './health';
import type { OpsLiveView } from './live';
import { OPS_SERVICES, type OpsServiceId, type OpsServiceState } from './types';

const events = [1, 2, 3].map((ago) => eventRow('chart', 'failed', OPEN_AT - ago * MIN, { stage: 'daily', code: 'invalid-provider-response', message: 'bad shape', build: 'abc1234', trace: 't1' }));
const view = (): OpsLiveView => {
  const store = emptyStore({ recent: events, events: [...events].reverse() });
  return {
    at: OPEN_AT, store: 'ready', report: evaluateOps({ evidence: healthyEvidence(OPEN_AT), store, now: OPEN_AT }), lastId: 1,
    names: Object.fromEntries(OPS_SERVICES.map((id) => [id, { name: id, short: id, provider: id }])) as OpsLiveView['names'],
    events: store.events, minutes: [], jobs: [], incidents: [], news: { steps: [], facts: null }, quota: null, usage: null, aiPausedUntil: null, webhookAt: null,
    deploy: { build: 'abc1234', at: null },
  };
};
const state = (extra: Partial<OpsServiceState>): OpsServiceState => ({
  id: 'options' as OpsServiceId, level: 'slow', cause: 'root', because: null, headline: 'x', detail: 'x', code: 'http_429', lastAt: null, fix: null, backAt: null, overdue: false, ...extra,
});

describe('when it is back', () => {
  it('gives the clock in Bangkok and how long that is', () => {
    expect(backAtText(Date.parse('2026-12-17T00:00:00Z'), Date.parse('2026-12-16T20:40:00Z'))).toBe('กลับมา 07:00 น. · อีก 3 ชม. 20 นาที');
    expect([untilText(OPEN_AT + 5_000, OPEN_AT), untilText(OPEN_AT + 2 * 60 * MIN, OPEN_AT), untilText(OPEN_AT - 1, OPEN_AT)]).toEqual(['1 นาที', '2 ชม.', 'ไม่ถึงนาที']);
  });
  it('admits when nobody said, and asks no waiting of a green or a red one', () => {
    const shown = view();
    expect(waitText(state({}), shown)).toContain('ยังไม่รู้เวลากลับมา');
    expect(waitText(state({ backAt: OPEN_AT + 10 * MIN }), shown)).toContain('อีก 10 นาที');
    expect(waitText(state({ cause: 'follow', because: 'db' }), shown)).toBe('จะหายเมื่อdbกลับมา');
    expect(waitText(state({ level: 'down', fix: 'key' }), shown)).toBeNull();
    expect(waitText(state({ level: 'ok' }), shown)).toBeNull();
    // An operator's own pause is grey, and has a time.
    expect(waitText(state({ level: 'none', code: 'paused', backAt: OPEN_AT + 60 * MIN }), shown)).toContain('อีก 1 ชม.');
  });
});

it('writes down for whoever fixes it what broke, when and where it was seen', () => {
  const shown = view();
  const text = reportText(shown, shown.report.services.find((one) => one.id === 'chart')!, undefined, 'กราฟไม่ขึ้น');
  for (const part of ['(chart)', 'รหัส: invalid-provider-response', 'น่าจะเป็นที่โค้ด', 'build=abc1234', 'trace=t1', '"bad shape"', 'ยังไม่ใช่สาเหตุที่ยืนยันแล้ว']) expect(text).toContain(part);
  expect(text.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(3);
});

it('names no supplier in a file the browser loads', () => {
  for (const file of ['src/lib/ops/fix.ts', 'src/lib/ops/colour.ts', 'src/lib/ops/allowance.ts', 'src/components/admin/ops/OpsTodo.tsx', 'src/components/admin/ops/OpsAllowance.tsx']) {
    expect(readFileSync(file, 'utf8')).not.toMatch(/polygon|yahoo|alpaca|stripe|supabase|vercel|google|financial modeling|alpha vantage/i);
  }
});
