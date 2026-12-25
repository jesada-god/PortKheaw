import { NextResponse } from 'next/server';
import { sharedEvidence } from '@/src/lib/ops/live';
import { evaluateOps } from '@/src/lib/ops/health';
import { readOpsStore } from '@/src/lib/ops/store';
import { createAdminClient } from '@/src/lib/supabase/admin';

/**
 * For an uptime monitor outside the site: normal, or not. Nothing else.
 *
 * Public, so it never says which service, why, or since when. A problem is the
 * database being unreadable or a service down through its own fault. A service
 * nobody has used lately is not a problem.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FRESH_MS = 30_000;
let held: { at: number; healthy: Promise<boolean> } | null = null;

async function check(): Promise<boolean> {
  try {
    const [evidence, store] = await Promise.all([
      sharedEvidence(), readOpsStore({ client: createAdminClient(), as: 'server' }),
    ]);
    if (!evidence.db.ok) return false;
    // Anybody can post a forged webhook. That must not be a way to raise this alarm.
    return !evaluateOps({ evidence, store, now: Date.now() }).services
      .some((state) => state.level === 'down' && state.code !== 'invalid_signature');
  } catch {
    return false;
  }
}

export async function GET(): Promise<NextResponse> {
  if (!held || Date.now() - held.at > FRESH_MS) held = { at: Date.now(), healthy: check() };
  const healthy = await held.healthy;
  return NextResponse.json({ status: healthy ? 'ok' : 'problem' }, {
    status: healthy ? 200 : 503,
    headers: { 'Cache-Control': 'no-store, max-age=0', 'CDN-Cache-Control': 'no-store' },
  });
}
