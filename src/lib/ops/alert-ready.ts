import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPushConfigured } from '@/src/lib/push/service';
import type { Database } from '@/src/types/database';

export interface AlertReadiness { ok: boolean; text: string }

/** Whether an alert would reach the phone of the operator looking at the page, and if not, what to do. */
export async function readAlertReadiness(client: SupabaseClient<Database>): Promise<AlertReadiness> {
  if (!isPushConfigured()) return { ok: false, text: 'ระบบส่งเข้ามือถือยังไม่ได้ตั้งค่า จะเห็นเฉพาะในกล่องแจ้งเตือน' };
  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error('no user');
    const signal = AbortSignal.timeout(2_500);
    const [devices, settings] = await Promise.all([
      client.from('push_subscriptions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('enabled', true).abortSignal(signal),
      client.from('user_settings').select('push_enabled, quiet_hours_enabled, quiet_hours_start, quiet_hours_end').eq('user_id', user.id).abortSignal(signal).maybeSingle(),
    ]);
    if (devices.error || settings.error || devices.count === null) throw new Error('unread');
    if (!devices.count) return { ok: false, text: 'บัญชีนี้ยังไม่มีเครื่องที่รับแจ้งเตือน เปิดได้ที่หน้าตั้งค่าบนมือถือของคุณ' };
    if (!settings.data?.push_enabled) return { ok: false, text: 'บัญชีนี้ปิดการแจ้งเตือนเข้าเครื่องไว้' };
    const quiet = settings.data.quiet_hours_enabled
      ? ` · ช่วงห้ามรบกวน ${settings.data.quiet_hours_start.slice(0, 5)}–${settings.data.quiet_hours_end.slice(0, 5)} จะส่งทีหลัง` : '';
    return { ok: true, text: `พร้อมส่งเข้า ${devices.count} เครื่อง${quiet}` };
  } catch {
    return { ok: false, text: 'ตรวจไม่ได้ตอนนี้' };
  }
}
