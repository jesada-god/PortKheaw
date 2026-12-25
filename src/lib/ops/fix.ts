import { ALLOWANCE_CODES } from './colour';
import type { OpsLiveView } from './live';
import type { OpsEventRow, OpsFix, OpsIncidentRow, OpsServiceState } from './types';
import { clockText, lengthText, stageText, timeText } from './view';

/*
 * Words for the two colours that ask something of the operator: wait until when,
 * or go where. Pure, and safe for the browser: no supplier is named here.
 */

export const FIX_TEXT: Readonly<Record<OpsFix, { label: string; how: string }>> = {
  code: { label: 'น่าจะเป็นที่โค้ด', how: 'คัดลอกรายละเอียดด้านล่างไปให้ Claude หาสาเหตุและแก้' },
  key: { label: 'กุญแจหรือสิทธิ์', how: 'ตรวจกุญแจและแพ็กเกจของผู้ให้บริการ แล้วใส่ค่าใหม่ในการตั้งค่าเว็บ ไม่ต้องแก้โค้ด' },
  db: { label: 'ฐานข้อมูล', how: 'เปิดหน้าจัดการฐานข้อมูล ดูว่ายังทำงาน พื้นที่ไม่เต็ม และไม่ได้ถูกพักไว้' },
  billing: { label: 'บิลลิ่ง', how: 'เปิดหน้าบิลลิ่ง ตรวจรายการที่ค้าง' },
  timer: { label: 'ตัวตั้งเวลา', how: 'ตรวจว่างานตั้งเวลายังเปิดอยู่ งานไม่ได้ถูกเรียกตามรอบ' },
};

/** `3 ชม. 20 นาที` until then. */
export function untilText(at: number, now: number): string {
  const minutes = Math.max(0, Math.ceil((at - now) / 60_000));
  if (minutes < 1) return 'ไม่ถึงนาที';
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} ชม.${minutes % 60 ? ` ${minutes % 60} นาที` : ''}` : `${minutes} นาที`;
}
export const backAtText = (at: number, now: number) => `กลับมา ${timeText(at)} น. · อีก ${untilText(at, now)}`;

/** What the operator is waiting for. Null when there is nothing to wait for. */
export function waitText(state: OpsServiceState, view: Pick<OpsLiveView, 'names' | 'at'>): string | null {
  if (state.backAt !== null && state.backAt > view.at) return backAtText(state.backAt, view.at);
  if (state.level !== 'slow') return null;
  if (state.cause === 'follow' && state.because) return `จะหายเมื่อ${view.names[state.because].name}กลับมา`;
  switch (state.code) {
    case 'quota_near': return 'ยังใช้ได้ แค่ใกล้เต็ม';
    case 'slow': return 'ยังใช้ได้ แค่ช้า';
    case 'recovering': return 'ใกล้กลับมาปกติแล้ว';
    default: return ALLOWANCE_CODES.has(state.code ?? '') ? 'ยังไม่รู้เวลากลับมา ผู้ให้บริการไม่ได้บอก' : 'ระบบลองใหม่เอง ยังไม่รู้เวลากลับมา';
  }
}

/** The last failures of a service, newest first. */
export const failuresOf = (view: OpsLiveView, state: OpsServiceState): OpsEventRow[] =>
  view.events.filter((row) => row.service === state.id && (row.status === 'failed' || (row.status === 'empty' && state.code === 'empty'))).reverse().slice(0, 5);

/** Everything somebody fixing it would ask for first. Holds what the screen holds: no account, address or key. */
export function reportText(view: OpsLiveView, state: OpsServiceState, open: OpsIncidentRow | undefined, impact: string): string {
  const name = view.names[state.id];
  const rows = failuresOf(view, state).map((row) =>
    `- ${clockText(row.at)} ${stageText(row)} [${row.stage}] ${row.status} code=${row.code ?? '-'}${row.ms === null ? '' : ` ${row.ms}ms`}${row.build ? ` build=${row.build}` : ''}${row.trace ? ` trace=${row.trace}` : ''}${row.message ? ` "${row.message}"` : ''}`);
  return [
    'PortKheaw มีบริการที่ขึ้นสีแดงในศูนย์ปฏิบัติการ ช่วยหาสาเหตุและแก้ให้หน่อย',
    '',
    `บริการ: ${name.name} (${state.id}) · ผู้ให้บริการ: ${name.provider}`,
    `อาการ: ${state.headline} · ${state.detail}`,
    `รหัส: ${state.code ?? 'ไม่มี'}`,
    `ระบบคิดว่าต้องแก้ที่: ${state.fix ? FIX_TEXT[state.fix].label : '-'}${state.overdue ? ' (ควรหายเองแต่ไม่หาย)' : ''}`,
    `เริ่ม: ${open ? `${new Date(open.openedAt).toISOString()} (นาน ${lengthText(view.at - open.openedAt)})` : 'ยังไม่ได้บันทึก'}`,
    `กระทบ: ${impact}`,
    `โค้ดที่ใช้อยู่: ${view.deploy.build ?? 'ไม่ทราบ'}${view.deploy.at ? ` ขึ้นเมื่อ ${new Date(view.deploy.at).toISOString()}` : ''}`,
    '',
    'ครั้งที่พังล่าสุด (เวลาไทย):',
    ...(rows.length ? rows : ['- ไม่มีรายการใน 60 นาทีที่ผ่านมา']),
    '',
    'เริ่มดูที่ src/lib/ops/health.ts และจุดที่เรียก recordOpsEvent ของขั้นนั้น นี่คืออาการที่วัดได้ ยังไม่ใช่สาเหตุที่ยืนยันแล้ว',
  ].join('\n');
}
