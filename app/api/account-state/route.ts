import { NextResponse } from 'next/server';
import { z } from 'zod';
import { watchRoute } from '@/src/lib/ops/watch-route';
import { createClient } from '@/src/lib/supabase/server';

/** What one account set or left open, shared by its devices. See `src/lib/account-state/client.ts`. */

const MAX_BODY_BYTES = 200_000;
const bodySchema = z.object({
  items: z.array(z.object({
    key: z.string().regex(/^[a-z-]{1,32}(:[A-Z0-9][A-Z0-9.-]{0,19})?$/),
    value: z.json(),
  })).min(1).max(50),
});

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function authenticated() {
  const client = await createClient();
  if (!client) return null;
  const { data: { user } } = await client.auth.getUser();
  return user ? { client, user } : null;
}

async function getHandler() {
  const auth = await authenticated();
  if (!auth) return reply({ error: 'Authentication required' }, 401);
  const [state, settings] = await Promise.all([
    auth.client.from('user_synced_state').select('key, value').eq('user_id', auth.user.id).limit(500),
    auth.client.from('user_settings').select('language').eq('user_id', auth.user.id).maybeSingle(),
  ]);
  if (state.error) return reply({ error: 'Unable to read account state' }, 503);
  return reply({ data: { items: state.data, language: settings.data?.language ?? null } });
}

async function putHandler(request: Request) {
  const auth = await authenticated();
  if (!auth) return reply({ error: 'Authentication required' }, 401);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return reply({ error: 'Payload too large' }, 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* refused below */ }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return reply({ error: 'Invalid account state' }, 400);
  const now = new Date().toISOString();
  const { error } = await auth.client.from('user_synced_state').upsert(
    parsed.data.items.map(({ key, value }) => ({ user_id: auth.user.id, key, value, updated_at: now })),
    { onConflict: 'user_id,key' },
  );
  // 23514 is a value the table refuses, such as one too large: sending it again cannot help.
  if (error) return reply({ error: 'Unable to save account state' }, error.code === '23514' ? 400 : 503);
  return reply({ data: { saved: true } });
}

export const GET = watchRoute('account-state', getHandler);
export const PUT = watchRoute('account-state', putHandler);
