import type { OpsCounts } from '@/src/components/admin/ops/OpsShell';
import { resolveAdminAssurance } from '@/src/lib/security/admin-assurance-server';
import { createClient } from '@/src/lib/supabase/server';

/**
 * How many things are waiting, for the badges in the console's menu.
 *
 * Only for an operator who has presented the second factor: the frame is drawn
 * around the page that asks for it too. Row-level security decides what is
 * counted, and any failure is simply no badge.
 */
export async function loadOpsCounts(): Promise<OpsCounts | null> {
  try {
    if (!(await resolveAdminAssurance()).satisfied) return null;
    const client = await createClient();
    if (!client) return null;
    const [support, refunds, billing] = await Promise.all([
      client.from('support_tickets').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_progress']),
      client.from('refund_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'reviewing', 'approved']),
      client.rpc('admin_open_billing_issues', { input_user_id: null, input_limit: 50 }),
    ]);
    return { support: support.count ?? 0, refunds: refunds.count ?? 0, billing: billing.data?.length ?? 0 };
  } catch {
    return null;
  }
}
