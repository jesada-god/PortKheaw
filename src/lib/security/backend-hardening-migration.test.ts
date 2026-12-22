import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Contract for `202611260001_backend_security_hardening.sql`. Source-level, like
 * the other migration contracts here; the role/AAL behaviour itself must still
 * be exercised against a real database (see docs/operations/backend-audit-2026-11-26.md).
 */
const sql = readFileSync('supabase/migrations/202611260001_backend_security_hardening.sql', 'utf8');

describe('backend security hardening migration', () => {
  it('requires aal2 and the caller\'s own id for user-JWT operator checks (A01, N4)', () => {
    expect(sql).toMatch(/->> 'aal', 'aal1'\) = 'aal2'/);
    expect(sql).toContain("current_setting('request.jwt.claims', true)");
    expect(sql).toMatch(/input_user_id = auth\.uid\(\)/);
  });

  it('enforces the lockdown on operator content, rollout and support writes (A02)', () => {
    for (const table of ['app_release_notes', 'beta_program_state', 'beta_invites', 'support_audit_events']) {
      expect(sql).toContain(`on public.${table}`);
    }
    // The toggles' own tables stay writable so the switch can be released.
    expect(sql).not.toMatch(/trigger[^;]*on public\.app_runtime_settings/i);
  });

  it('takes the rate limiter away from client roles (N1)', () => {
    expect(sql).toMatch(/revoke all on function public\.consume_rate_limit\(text, integer, integer\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/grant execute on function public\.consume_rate_limit[^;]*(anon|authenticated)/);
  });

  it('throttles and scopes the security-event and funnel writers (N2, N3)', () => {
    expect(sql).toContain("return 'throttled'");
    expect(sql).toMatch(/'admin\.access\.granted', 'admin\.destructive\.performed', 'security\.subscription\.override'/);
    expect(sql).toMatch(/requesting_user is null and input_event_key in/);
  });

  it('audits every privilege change on user_roles (N5)', () => {
    expect(sql).toMatch(/after insert or update or delete on public\.user_roles/);
    expect(sql).toContain("'security.role.changed'");
  });
});
