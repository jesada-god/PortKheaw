import { NextResponse, type NextRequest } from 'next/server';
import { loadOpsLive } from '@/src/lib/ops/live';
import { readOpsWeek } from '@/src/lib/ops/store';
import { requireAdminAssurance } from '@/src/lib/security/admin-assurance-server';
import { consumeRateLimit, resolveClientAddress } from '@/src/lib/security/rate-limit';
import { requireAdmin } from '@/src/lib/subscription/account-access';
import { createClient } from '@/src/lib/supabase/server';

/**
 * What the operations screen asks for every five seconds.
 *
 * It lives under `/admin`, so the hidden address and the middleware gate cover
 * it, and it checks the role and the second factor again for itself. `after` is
 * the newest event the screen already has; only later ones are sent. `view=week`
 * asks for the seven-day counts instead, once, when that part is opened.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const answer = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', ...headers } });

export async function GET(request: NextRequest): Promise<NextResponse> {
  let userId: string | null;
  try {
    userId = (await requireAdmin()).userId;
  } catch {
    // The same answer as an address that does not exist.
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
  try {
    await requireAdminAssurance();
  } catch {
    return answer({ error: 'verify' }, 403);
  }
  const client = await createClient();
  if (!client) return answer({ error: 'unavailable' }, 503);
  const limit = await consumeRateLimit(client, { scope: 'admin.live', userId, clientAddress: await resolveClientAddress() });
  if (!limit.allowed) return answer({ error: 'slow_down' }, 429, { 'Retry-After': String(limit.retryAfterSeconds) });

  if (request.nextUrl.searchParams.get('view') === 'week') return answer(await readOpsWeek(client), 200);

  const supplied = request.nextUrl.searchParams.get('after');
  const after = supplied && /^\d{1,15}$/.test(supplied) ? Number(supplied) : null;
  try {
    return answer(await loadOpsLive(client, after), 200);
  } catch {
    return answer({ error: 'unavailable' }, 503);
  }
}
