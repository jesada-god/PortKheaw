import { describe, expect, it } from 'vitest';
import { allowances } from './allowance';
import { eventRow, MIN, OPEN_AT } from './fixtures';
import type { OpsLiveView } from './live';
import type { OpsEventRow } from './types';

const row = (extra: object = {}) => ({ id: 'polygon', name: 'P', today: 10, failedToday: 0, usual: 9, limit: null, ...extra });
const of = (usage: ReturnType<typeof row>[] | null, events: OpsEventRow[] = [], quota: OpsLiveView['quota'] = null) =>
  allowances({ at: OPEN_AT, usage, events, quota, names: { gemini: { name: 'G' } } } as unknown as OpsLiveView);
const refused = (ago: number, meta = {}) => eventRow('price', 'failed', OPEN_AT - ago, { provider: 'polygon', code: 'rate-limited', meta });

describe('one supplier’s allowance', () => {
  it('is yellow while the last call was refused, with the time it gave or none', () => {
    expect(of([row()], [refused(MIN, { retryAfter: 600 })])[0]).toMatchObject({ level: 'slow', word: 'เต็ม', backAt: OPEN_AT + 9 * MIN });
    expect(of([row()], [refused(MIN)])[0]).toMatchObject({ level: 'slow', spent: true, backAt: null });
  });
  it('is free again after that time, after a quarter of an hour, or once a call passes', () => {
    expect(of([row()], [refused(2 * MIN, { retryAfter: 60 })])[0]!.spent).toBe(false);
    expect(of([row()], [refused(16 * MIN)])[0]!.spent).toBe(false);
    expect(of([row()], [refused(MIN), eventRow('price', 'ok', OPEN_AT, { provider: 'polygon' })])[0]!.spent).toBe(false);
  });
  it('goes by the limit where one is known, and does not call an unknown one green', () => {
    expect(of([row({ limit: 25, today: 20 })])[0]).toMatchObject({ level: 'slow', word: 'ใกล้เต็ม' });
    expect(of([row({ limit: 25, today: 25 })])[0]).toMatchObject({ level: 'slow', word: 'เต็ม', backAt: null });
    expect(of([row({ limit: 250 })])[0]).toMatchObject({ level: 'ok' });
    expect(of([row()])[0]).toMatchObject({ level: 'none', word: 'ไม่ทราบเพดาน' });
  });
  it('takes the model’s own count, which comes back at 07:00 in Bangkok, and puts what is full first', () => {
    const quota = { usedToday: 200, limit: 200, tokensIn: 0, tokensOut: 0, fullAt: null };
    const rows = of([row({ id: 'gemini', today: 230, failedToday: 4 }), row()], [], quota);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'gemini', today: 200, limit: 200, failedToday: 4, backAt: Date.parse('2026-12-17T00:00:00Z') });
    expect(of(null)).toEqual([]);
    const both = of([row({ id: 'gemini' })], [], { ...quota, usedToday: 5, briefsToday: 60, briefsLimit: 60 });
    expect(both.map((item) => [item.id, item.today, item.word])).toEqual([['gemini-brief', 60, 'เต็ม'], ['gemini', 5, 'ใช้ได้']]);
    expect(both[0]!.backAt).toBe(Date.parse('2026-12-17T00:00:00Z'));
  });
});
