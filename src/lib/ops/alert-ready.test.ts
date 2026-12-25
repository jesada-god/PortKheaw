import { beforeEach, describe, expect, it, vi } from 'vitest';

const configured = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/push/service', () => ({ isPushConfigured: configured }));
import { readAlertReadiness } from './alert-ready';

function client(devices: number | null, settings: object | null) {
  const query = (answer: object) => {
    const chain = Object.assign(Promise.resolve(answer), {} as Record<string, unknown>);
    for (const name of ['select', 'eq', 'abortSignal', 'maybeSingle']) chain[name] = () => chain;
    return chain;
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) },
    from: (table: string) => query(table === 'user_settings' ? { data: settings, error: null } : { count: devices, error: devices === null ? { code: 'x' } : null }),
  } as unknown as Parameters<typeof readAlertReadiness>[0];
}
const on = { push_enabled: true, quiet_hours_enabled: false, quiet_hours_start: '22:00:00', quiet_hours_end: '07:00:00' };
beforeEach(() => configured.mockReset().mockReturnValue(true));

describe('whether an alert would arrive', () => {
  it('is ready with a device and the switch on, and mentions quiet hours', async () => {
    expect(await readAlertReadiness(client(2, on))).toEqual({ ok: true, text: 'พร้อมส่งเข้า 2 เครื่อง' });
    expect((await readAlertReadiness(client(1, { ...on, quiet_hours_enabled: true }))).text).toContain('22:00–07:00');
  });
  it('says what is missing, and never guesses that it is ready', async () => {
    expect((await readAlertReadiness(client(0, on))).text).toContain('ยังไม่มีเครื่อง');
    expect((await readAlertReadiness(client(1, { ...on, push_enabled: false }))).ok).toBe(false);
    expect(await readAlertReadiness(client(null, on))).toEqual({ ok: false, text: 'ตรวจไม่ได้ตอนนี้' });
    configured.mockReturnValue(false);
    expect((await readAlertReadiness(client(1, on))).ok).toBe(false);
  });
});
