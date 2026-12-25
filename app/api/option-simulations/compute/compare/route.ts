import { watchRoute } from '@/src/lib/ops/watch-route';
import { NextResponse } from 'next/server';
import { computeWhatIf } from '@/src/lib/options-simulator/server-compute';
import { whatIfComparisonRequestSchema } from '@/src/lib/options-simulator/validation';
import { ConcurrencyGate, SIMULATION_CONCURRENCY } from '@/src/lib/security/compute-guard';
import { guardApiRequest } from '@/src/lib/security/request-guard';
import { withEntitledCacheHeaders } from '@/src/lib/subscription/entitled-response';
import { resolveRequestAccountAccess } from '@/src/lib/subscription/account-access';
import { guardRouteEntitlement } from '@/src/lib/subscription/server-entitlement';

const MAX_BODY_BYTES = 100_000;
const gate = new ConcurrencyGate(SIMULATION_CONCURRENCY);

/**
 * The What-If calculation for up to three contracts at once. It is the same
 * function the single route runs, called once per contract, so a compared number
 * can never differ from the one the reader gets after choosing that contract.
 * One request, so comparing does not use up the reader's calculation allowance.
 */
async function postHandler(request: Request) {
  const entitlement = await guardRouteEntitlement('simulator.what_if');
  if (entitlement.denied) return entitlement.denied;
  const { tier } = entitlement.entitlement;
  const fail = (code: string, message: string, status: number) => withEntitledCacheHeaders(NextResponse.json({ data: null, error: { code, message } }, { status }), tier);

  const access = await resolveRequestAccountAccess();
  const limited = await guardApiRequest(request, { abuseClass: 'expensive', scope: 'simulator.compute', userId: access.userId, operation: 'compare' });
  if (limited.refusal) return limited.refusal;

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return fail('payload-too-large', 'ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด', 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = whatIfComparisonRequestSchema.safeParse(body);
  if (!parsed.success) return fail('invalid-calculation-input', 'ข้อมูลสำหรับเทียบสัญญาไม่ถูกต้อง', 400);

  try {
    const run = await gate.run(() => parsed.data.inputs.map((input) => computeWhatIf(input).valuation));
    if (!run.ok) return fail('calculation-busy', 'ระบบกำลังประมวลผลคำขออื่นอยู่ กรุณาลองใหม่อีกครั้งในอีกสักครู่', 429);
    return withEntitledCacheHeaders(NextResponse.json({ data: { valuations: run.value }, error: null }), tier);
  } catch {
    return fail('calculation-failed', 'ระบบคำนวณราคาไม่สำเร็จ กรุณาตรวจสอบข้อมูลที่กรอกแล้วลองใหม่', 422);
  }
}

export const POST = watchRoute('simulations-run', postHandler);
