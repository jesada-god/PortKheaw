import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminServiceDownNotification, adminServiceRecoveredNotification } from '@/src/lib/notifications/account-events';
import { notifyAdmins } from '@/src/lib/notifications/dispatch';
import { deliverPendingPushes } from '@/src/lib/push/service';
import type { Database } from '@/src/types/database';
import { SERVICE_LABELS } from './labels';
import { OPS_SERVICES } from './types';

const time = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const dueAlerts = z.array(z.object({
  id: z.number(), service: z.enum(OPS_SERVICES), headline: z.string(), now: time, opened_at: time, closed_at: time.nullable(),
}));

/**
 * Tells the operators, once, that a service broke and, once, that it recovered.
 *
 * It uses the Inbox and push the product already has, so an operator's own quiet
 * hours and switches apply. The mark is written after the Inbox row: a server
 * stopped between the two tries again, and the row's key keeps that to one.
 * When the database itself is down nothing here can run; that is what the
 * outside check is for.
 */
export async function sendOpsAlerts(client: SupabaseClient<Database>): Promise<number> {
  const { data, error } = await client.rpc('ops_due_alerts').abortSignal(AbortSignal.timeout(2_000));
  // Before 202612250004 is run there is no such function, and nobody is told.
  const due = error ? null : dueAlerts.safeParse(data);
  if (!due?.success) return 0;

  let told = 0;
  for (const row of due.data) {
    const facts = {
      incidentId: row.id, service: row.service, name: SERVICE_LABELS[row.service][0], headline: row.headline,
      openedAt: row.opened_at, observedAt: row.now,
    };
    const item = row.closed_at === null
      ? adminServiceDownNotification(facts)
      : adminServiceRecoveredNotification({ ...facts, closedAt: row.closed_at });
    if (await notifyAdmins(item, client) === 0) continue;
    await client.rpc('ops_mark_alerted', { p_id: row.id, p_recovered: row.closed_at !== null }).abortSignal(AbortSignal.timeout(2_000));
    told += 1;
  }
  // Now rather than with the next alerts round, a quarter of an hour away.
  if (told) await deliverPendingPushes(client, 20);
  return told;
}
