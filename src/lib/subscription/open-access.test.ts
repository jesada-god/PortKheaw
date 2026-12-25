import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveAccountAccess } from './admin-access';
import { OPEN_ACCESS } from './open-access';

const NOW = '2026-12-25T12:00:00.000Z';
const LATER = '2026-12-25T13:00:00.000Z';
const MEMBER = '00000000-0000-4000-8000-000000000001';
const ADMIN = '00000000-0000-4000-8000-000000000002';
const STRANGER = '00000000-0000-4000-8000-000000000003';

const access = (role: string, previewMode: string, openAccess: boolean) => resolveAccountAccess({
  role, previewMode, previewExpiresAt: LATER, subscriptionEffectiveTier: 'basic', now: NOW, openAccess,
});

describe('open access in the application', () => {
  it('opens everything to a member without touching the plan they hold', () => {
    expect(access('user', 'actual', true)).toMatchObject({
      effectiveAccessTier: 'elite', subscriptionEffectiveTier: 'basic', isAdmin: false,
    });
    expect(access('user', 'actual', false).effectiveAccessTier).toBe('basic');
  });

  it('keeps an administrator preview faithful to the plan being previewed', () => {
    expect(access('admin', 'basic', true).effectiveAccessTier).toBe('basic');
  });
});

describe('open access in the database', () => {
  let db: PGlite;
  const tier = async (id: string | null) => (await db.query<{ tier: string }>(
    `select public.resolve_effective_access_tier($1::uuid, timestamptz '${NOW}') as tier`, [id],
  )).rows[0].tier;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated;
      create table public.user_subscriptions (user_id uuid primary key);
      create table public.user_roles (user_id uuid primary key, role text);
      create table public.admin_access_previews (user_id uuid primary key, mode text, expires_at timestamptz);
      create function public.resolve_effective_subscription_tier(uuid, timestamptz) returns text
        language sql stable as $$ select 'basic'::text $$;
      insert into public.user_subscriptions values ('${MEMBER}'), ('${ADMIN}');
      insert into public.user_roles values ('${ADMIN}', 'admin');
    `);
    await db.exec(readFileSync('supabase/migrations/202612250005_open_access.sql', 'utf8'));
  });

  it('agrees with the application', async () => {
    expect(await tier(MEMBER)).toBe(access('user', 'actual', OPEN_ACCESS).effectiveAccessTier);
    await db.exec(`insert into public.admin_access_previews values ('${ADMIN}', 'basic', '${LATER}')`);
    expect(await tier(ADMIN)).toBe('basic');
  });

  it('opens nothing for an unknown or missing account', async () => {
    expect(await tier(STRANGER)).toBe('basic');
    expect(await tier(null)).toBe('basic');
  });

  it('is undone by the rollback file', async () => {
    await db.exec(readFileSync('docs/operations/open-access-rollback.sql', 'utf8'));
    expect(await tier(MEMBER)).toBe('basic');
  });
});
