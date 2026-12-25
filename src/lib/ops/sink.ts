import 'server-only';
import { createAdminClient } from '@/src/lib/supabase/admin';
import type { Json } from '@/src/types/database';
import type { OpsBatch, OpsWrite } from './record';

export const isMissingOpsSchema = (code: string | undefined) =>
  code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01';

export const writeOpsBatch: OpsWrite = async (batch: OpsBatch, timeoutMs) => {
  const client = createAdminClient();
  if (!client) return 'missing';
  const { error } = await client.rpc('ops_record', {
    p_events: batch.p_events as Json, p_minutes: batch.p_minutes as Json, p_jobs: batch.p_jobs as Json,
  }).abortSignal(AbortSignal.timeout(timeoutMs));
  if (!error) return 'ok';
  return isMissingOpsSchema(error.code) ? 'missing' : 'failed';
};
