import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/src/lib/supabase/admin';
import { WRITE_TIMEOUT_MS } from './record';

/** Counting has no ceiling of its own; the column is a 32-bit integer. */
const NO_LIMIT = 2_000_000_000;

/** Adds to today's total. `reserve_news_quota` adds under a row lock, so servers never overwrite each other. */
export async function addDailyUsage(bucket: string, amount: number): Promise<boolean> {
  const client = createAdminClient() as unknown as SupabaseClient | null;
  if (!client) return true;
  const { error } = await client
    .rpc('reserve_news_quota', { p_bucket: bucket, p_limit: NO_LIMIT, p_amount: amount })
    .abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
  return !error;
}
