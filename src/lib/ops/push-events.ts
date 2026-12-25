import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deliverPendingPushes, type PushDeliverySummary } from '@/src/lib/push/service';
import type { Database } from '@/src/types/database';
import { recordOpsEvent } from './record';

/**
 * Sends what is waiting and writes down whether it went. A round with nothing to
 * send is not an event. A phone that was replaced refuses its old address, so a
 * few refusals are ordinary and only a round where nothing arrived is a failure.
 */
export async function deliverWatchedPushes(client: SupabaseClient<Database>, limit?: number): Promise<PushDeliverySummary> {
  const startedAt = Date.now();
  const write = (status: 'ok' | 'failed', code: string | null) =>
    recordOpsEvent({ service: 'cron', stage: 'push', status, code, ms: Date.now() - startedAt });
  try {
    const summary = await deliverPendingPushes(client, limit);
    const refused = summary.failed + summary.retried;
    if (summary.sent || refused) write(!summary.sent && refused >= 3 ? 'failed' : 'ok', !summary.sent && refused >= 3 ? 'push_refused' : null);
    return summary;
  } catch (cause) {
    write('failed', 'push_failed');
    throw cause;
  }
}
