'use server';

import { revalidatePath } from 'next/cache';
import { captureServerError } from '@/src/lib/monitoring/report';
import { resolveRequestId } from '@/src/lib/monitoring/request-id';
import { forgetEvidence } from '@/src/lib/ops/live';
import { isMissingOpsSchema } from '@/src/lib/ops/sink';
import {
  ASSURANCE_DENIAL_MESSAGE, isAssuranceRequiredError, requireAdminMutation,
} from '@/src/lib/security/admin-assurance-server';
import { isSecurityLockdownError, LOCKDOWN_DENIAL_MESSAGE } from '@/src/lib/security/lockdown-server';
import { consumeRateLimit, rateLimitMessage, resolveClientAddress } from '@/src/lib/security/rate-limit';
import { isAdminRequiredError } from '@/src/lib/subscription/account-access';
import { createClient } from '@/src/lib/supabase/server';

/**
 * The two things the operations screen may change: put failed stories back in the
 * queue, and pause the model for a while.
 *
 * Neither calls Gemini or the news provider. Each is one transaction in the
 * database, which checks the role again, writes the audit row and refuses to do
 * the same press twice.
 */

export interface OpsActionResult { ok: boolean; message: string }

const UNAVAILABLE = 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
const FORBIDDEN = 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้';
const NOT_INSTALLED = 'ยังใช้ปุ่มนี้ไม่ได้ ต้องรัน SQL ของศูนย์ปฏิบัติการก่อน';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAUSE_MINUTES = [0, 60, 360, 1440];

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;
type Answer = { outcome?: unknown; count?: unknown; until?: unknown; repeated?: unknown };

async function press(
  formData: FormData,
  run: (client: Client, actionId: string, requestId: string) => PromiseLike<{ data: unknown; error: { code?: string } | null }>,
  say: (answer: Answer) => OpsActionResult,
): Promise<OpsActionResult> {
  let userId: string | null;
  try {
    userId = (await requireAdminMutation()).userId;
  } catch (cause) {
    if (isAssuranceRequiredError(cause)) return { ok: false, message: ASSURANCE_DENIAL_MESSAGE };
    if (isSecurityLockdownError(cause)) return { ok: false, message: LOCKDOWN_DENIAL_MESSAGE };
    return { ok: false, message: isAdminRequiredError(cause) ? FORBIDDEN : UNAVAILABLE };
  }
  const actionId = formData.get('actionId');
  if (typeof actionId !== 'string' || !UUID.test(actionId)) return { ok: false, message: UNAVAILABLE };
  if (formData.get('confirm') !== 'yes') return { ok: false, message: 'กรุณายืนยันก่อนทำรายการ' };

  const client = await createClient();
  if (!client) return { ok: false, message: UNAVAILABLE };
  const limit = await consumeRateLimit(client, { scope: 'admin.mutation', userId, clientAddress: await resolveClientAddress() });
  if (!limit.allowed) return { ok: false, message: rateLimitMessage(limit.retryAfterSeconds) };

  try {
    const { data, error } = await run(client, actionId, await resolveRequestId());
    if (error) {
      if (isMissingOpsSchema(error.code)) return { ok: false, message: NOT_INSTALLED };
      throw error;
    }
    forgetEvidence();
    revalidatePath('/admin', 'layout');
    return say((data ?? {}) as Answer);
  } catch (cause) {
    captureServerError({ scope: 'admin.ops.action', cause });
    return { ok: false, message: UNAVAILABLE };
  }
}

/** Puts at most 20 failed stories back in the queue. The next news round takes them. */
export async function retryFailedNewsAction(formData: FormData): Promise<OpsActionResult> {
  return press(
    formData,
    (client, actionId, requestId) => client.rpc('admin_ops_retry_news', { p_action_id: actionId, p_request_id: requestId }),
    ({ outcome, count }) => outcome === 'queued'
      ? { ok: true, message: `ส่งกลับเข้าคิวแล้ว ${Number(count)} ข่าว รอบข่าวถัดไปจะลองให้` }
      : outcome === 'nothing' ? { ok: true, message: 'ไม่มีข่าวที่ค้างอยู่' } : { ok: false, message: UNAVAILABLE },
  );
}

/** `minutes` 0 resumes; otherwise the pause ends by itself. */
export async function setAiPauseAction(formData: FormData): Promise<OpsActionResult> {
  const minutes = Number(formData.get('minutes') ?? Number.NaN);
  return press(
    formData,
    (client, actionId, requestId) => client.rpc('admin_ops_pause_ai', {
      p_action_id: actionId, p_minutes: PAUSE_MINUTES.includes(minutes) ? minutes : -1, p_request_id: requestId,
    }),
    ({ outcome, until }) => {
      if (outcome === 'resumed') return { ok: true, message: 'เปิด AI แล้ว รอบข่าวถัดไปจะสรุปต่อ' };
      if (outcome !== 'paused' || typeof until !== 'string') return { ok: false, message: UNAVAILABLE };
      const time = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(until));
      return { ok: true, message: `หยุด AI แล้ว จะเปิดเอง ${time} น.` };
    },
  );
}
