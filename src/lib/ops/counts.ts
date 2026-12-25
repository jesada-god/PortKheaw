import type { OpsCounts } from '@/src/components/admin/ops/OpsShell';
import { resolveAdminAssurance } from '@/src/lib/security/admin-assurance-server';
import { createClient } from '@/src/lib/supabase/server';

/**
 * How many things are waiting, for the badges in the console's menu.
 *
 * Only for an operator who has presented the second factor: the frame is drawn
 * around the page that asks for it too. Row-level security decides what is
 * counted. A count that could not be read is `null`, which the menu marks: a
 * missing badge means "nothing waiting" and may not be used for "not known".
 */
const UNREAD: OpsCounts = { support: null, refunds: null, billing: null };

export async function loadOpsCounts(): Promise<OpsCounts | null> {
  try {
    if (!(await resolveAdminAssurance()).satisfied) return null;
    const client = await createClient();
    if (!client) return UNREAD;
    const [support, refunds, billing] = await Promise.all([
      client.from('support_tickets').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_progress']),
      client.from('refund_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'reviewing', 'approved']),
      client.rpc('admin_open_billing_issues', { input_user_id: null, input_limit: 200 }),
    ]);
    return {
      support: support.error ? null : support.count,
      refunds: refunds.error ? null : refunds.count,
      billing: billing.error ? null : billing.data?.length ?? null,
    };
  } catch {
    return UNREAD;
  }
}
