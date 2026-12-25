import { beforeEach, describe, expect, it, vi } from 'vitest';

const deliver = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/push/service', () => ({ deliverPendingPushes: deliver }));

import { sendOpsAlerts } from './alert';

const NOW = '2026-12-16T16:00:00+00:00';
const down = { id: 4, service: 'price', headline: 'ตอบช้าเกินเวลา', now: NOW, opened_at: '2026-12-16T15:42:00+00:00', closed_at: null };

type Answer = { data: unknown; error: unknown };
let due: Answer;
let enqueue: Answer;
let admins: string[];
let calls: Array<[string, Record<string, unknown>]>;
/** A builder that can be awaited, aborted or neither, like the real one. */
const answer = (value: Answer) => Object.assign(Promise.resolve(value), { abortSignal: () => Promise.resolve(value) });
const client = {
  rpc: (name: string, args: Record<string, unknown> = {}) => {
    calls.push([name, args]);
    return answer(name === 'ops_due_alerts' ? due : name === 'ops_mark_alerted' ? { data: null, error: null } : enqueue);
  },
  from: () => ({ select: () => ({ eq: (_column: string, role: string) => ({
    limit: async () => ({ data: role === 'admin' ? admins.map((user_id) => ({ user_id })) : [], error: null }),
  }) }) }),
} as unknown as Parameters<typeof sendOpsAlerts>[0];
const sent = (name: string) => calls.filter(([one]) => one === name).map(([, args]) => args);

beforeEach(() => {
  calls = []; admins = ['a', 'b'];
  due = { data: [down], error: null };
  enqueue = { data: 'id', error: null };
  deliver.mockReset().mockResolvedValue({});
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('telling the operators', () => {
  it('writes to each operator, marks it and sends it now', async () => {
    expect(await sendOpsAlerts(client)).toBe(1);
    expect(sent('enqueue_account_notification_service').map((one) => one.input_user_id)).toEqual(['a', 'b']);
    expect(sent('enqueue_account_notification_service')[0]).toMatchObject({
      input_title: 'ราคาหุ้นขัดข้อง', input_message: 'ตอบช้าเกินเวลา · เริ่ม 22:42 น.', input_observed_at: NOW,
      input_metadata: { kind: 'admin_service_down', href: '/admin/reliability', service: 'price' },
    });
    expect(sent('ops_mark_alerted')).toEqual([{ p_id: 4, p_recovered: false }]);
    expect(deliver).toHaveBeenCalledOnce();
  });
  it('says how long it lasted once it recovered, under a key of its own', async () => {
    await sendOpsAlerts(client);
    due.data = [{ ...down, closed_at: NOW }];
    await sendOpsAlerts(client);
    const [first, , again] = sent('enqueue_account_notification_service');
    expect(again).toMatchObject({ input_title: 'ราคาหุ้นกลับมาปกติแล้ว', input_message: 'เริ่มพัง 22:42 น. นานราว 18 นาที' });
    expect(again.input_idempotency_key).not.toBe(first.input_idempotency_key);
    expect(sent('ops_mark_alerted')[1]).toEqual({ p_id: 4, p_recovered: true });
  });
  it('leaves it for the next round when nobody could be told', async () => {
    enqueue = { data: null, error: { code: '57014' } };
    expect(await sendOpsAlerts(client)).toBe(0);
    expect(sent('ops_mark_alerted')).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();
  });
  it('does nothing before its migration is run, or on an answer it does not know', async () => {
    due = { data: null, error: { code: 'PGRST202' } };
    expect(await sendOpsAlerts(client)).toBe(0);
    due = { data: [{ ...down, service: 'users' }], error: null };
    expect(await sendOpsAlerts(client)).toBe(0);
    expect(sent('enqueue_account_notification_service')).toEqual([]);
  });
});
