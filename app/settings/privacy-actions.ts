'use server';

import { z } from 'zod';
import { createClient } from '@/src/lib/supabase/server';

/*
 * The eye button, kept on the account so every signed-in device agrees.
 *
 * Both actions are deliberately quiet: a signed-out visitor, a network fault,
 * or a database that has not had 202612240002 applied yet all come back as
 * "nothing to say", and the browser's own remembered value keeps working
 * exactly as before. Privacy must never fail OPEN because a sync failed.
 */

export interface AccountPrivacy {
  hidden: boolean;
  updatedAt: string | null;
}

async function signedIn() {
  const client = await createClient();
  if (!client) return null;
  const { data: { user } } = await client.auth.getUser();
  return user ? { client, user } : null;
}

export async function getAccountPrivacyAction(): Promise<AccountPrivacy | null> {
  try {
    const session = await signedIn();
    if (!session) return null;
    const { data, error } = await session.client.from('user_settings')
      .select('hide_balances, hide_balances_updated_at')
      .eq('user_id', session.user.id)
      .maybeSingle();
    if (error || !data || typeof data.hide_balances !== 'boolean') return null;
    return { hidden: data.hide_balances, updatedAt: data.hide_balances_updated_at ?? null };
  } catch {
    return null;
  }
}

const hiddenSchema = z.boolean();

export async function setAccountPrivacyAction(hidden: unknown): Promise<{ ok: boolean }> {
  const parsed = hiddenSchema.safeParse(hidden);
  if (!parsed.success) return { ok: false };
  try {
    const session = await signedIn();
    if (!session) return { ok: false };
    const now = new Date().toISOString();
    const { error } = await session.client.from('user_settings').upsert({
      user_id: session.user.id,
      hide_balances: parsed.data,
      hide_balances_updated_at: now,
      updated_at: now,
    }, { onConflict: 'user_id' });
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}
