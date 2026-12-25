import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The operator console, as middleware sees it.
 *
 * These cases exist because of a specific production failure. Authorization for
 * `/admin` lived in `app/admin/layout.tsx`, which called `notFound()` — and in
 * the App Router a layout and the page beneath it render **concurrently**. By
 * the time the layout refused, the console had already run and its rendered tree
 * was serialised into the response beside the 404 marker, under a 200, because
 * the shell had been flushed before either finished. Any signed-in reader could
 * `curl /admin` and read the console out of the payload.
 *
 * So the first refusal now happens before a renderer exists. What is asserted
 * here is the shape of that refusal:
 *
 *   * a non-operator with a valid session gets a 404 and *no* console;
 *   * an operator is not touched;
 *   * an unreadable role is not an operator — the check fails closed;
 *   * nothing outside `/admin` changed.
 *
 * This is one layer of three. `requireAdminPage()` refuses the render and the
 * database refuses the data; the contract tests assert both are still in place.
 */

type Role = 'admin' | 'user' | 'error';
type Assurance = 'aal1' | 'aal2';

interface MockUser { id: string; factors?: Array<{ id: string; status: string }> }

let currentUser: MockUser | null = null;
let currentRole: Role = 'user';
let currentAal: Assurance = 'aal2';
let accountAccessCalls = 0;
/** Extra claims for the session's token. */
let currentClaims: Record<string, unknown> = {};

/**
 * An access token carrying one claim: `aal`.
 *
 * Unsigned, because nothing under test verifies a signature —
 * `assuranceLevelFromToken` only decodes, and it is allowed to only decode
 * because the caller has already proved the token authentic through
 * `auth.getUser()`. Forging one here exercises exactly the path production uses.
 */
function tokenWithAal(aal: Assurance): string {
  const payload = Buffer.from(JSON.stringify({ aal, sub: 'reader-1', ...currentClaims })).toString('base64url');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;
}

vi.mock('@/src/config/env/client', () => ({
  isSupabaseConfigured: true,
  clientEnv: {
    NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'publishable-key',
  },
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser } }),
      getSession: async () => ({ data: { session: { access_token: tokenWithAal(currentAal) } } }),
    },
    rpc: async (name: string) => {
      if (name === 'resolve_maintenance_state') {
        return { data: [{ maintenance_enabled: false, is_admin: currentRole === 'admin' }], error: null };
      }
      if (name === 'get_my_account_access') {
        accountAccessCalls += 1;
        if (currentRole === 'error') return { data: null, error: { message: 'connection reset' } };
        return { data: [{ role: currentRole }], error: null };
      }
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    },
  }),
}));

let middleware: typeof import('./middleware').middleware;
let resetRuntimePostureCache: typeof import('./src/lib/security/posture-edge').resetRuntimePostureCache;

beforeEach(async () => {
  vi.resetModules();
  // The plain address, whatever this machine happens to have configured.
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  currentUser = null;
  currentRole = 'user';
  currentAal = 'aal2';
  currentClaims = {};
  accountAccessCalls = 0;
  ({ middleware } = await import('./middleware'));
  ({ resetRuntimePostureCache } = await import('./src/lib/security/posture-edge'));
  resetRuntimePostureCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  currentUser = null;
});

const CONSOLE_PATHS = [
  '/admin',
  '/admin/billing',
  '/admin/support',
  '/admin/support/2b0d5c9e-0000-4000-8000-000000000000',
  '/admin/refunds',
  '/admin/refunds/2b0d5c9e-0000-4000-8000-000000000000',
  '/admin/beta',
  '/admin/system',
] as const;

interface RequestOptions {
  role?: Role;
  signedIn?: boolean;
  method?: string;
  /** The assurance level of the session's token. Defaults to a verified one. */
  aal?: Assurance;
  /** Whether the account holds a verified second factor. */
  enrolled?: boolean;
}

function request(path: string, options: RequestOptions = {}) {
  const enrolled = options.enrolled ?? true;
  currentUser = options.signedIn === false
    ? null
    : { id: 'reader-1', factors: enrolled ? [{ id: 'factor-1', status: 'verified' }] : [] };
  currentRole = options.role ?? 'user';
  currentAal = options.aal ?? 'aal2';
  return middleware(new NextRequest(`https://portkheaw.app${path}`, { method: options.method ?? 'GET' }));
}

async function bodyOf(response: Response): Promise<string> {
  return response.body ? await response.text() : '';
}

describe('a signed-in non-operator and the console', () => {
  it('refuses every console URL with a 404', async () => {
    for (const path of CONSOLE_PATHS) {
      const response = await request(path);
      expect(`${path} -> ${response.status}`).toBe(`${path} -> 404`);
    }
  });

  /*
   * The whole incident, as one assertion. The refusal body must not carry the
   * console's markup, its data, or the names of the things it controls.
   */
  it('returns no operator markup, data or vocabulary in the refusal', async () => {
    const body = await bodyOf(await request('/admin'));
    for (const leak of [
      'ศูนย์ปฏิบัติการ', 'ปฏิบัติการบิลลิ่ง', 'ผู้ใช้งานทั้งหมด', 'เฉพาะผู้ดูแลระบบ',
      'admin_dashboard_overview', 'admin_audit_feed', 'self.__next_f',
      '/admin/billing', '/admin/system', '/admin/beta',
    ]) {
      expect(body).not.toContain(leak);
    }
  });

  it('says nothing about why — no 403, no redirect, no location', async () => {
    const response = await request('/admin/system');
    expect(response.status).not.toBe(403);
    expect(response.headers.get('location')).toBeNull();
  });

  it('never lets the answer be cached and handed to the next reader', async () => {
    const response = await request('/admin');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(response.headers.get('Cache-Control')).toContain('private');
  });

  it('carries the security headers the rest of the product carries', async () => {
    const response = await request('/admin');
    expect(response.headers.get('Content-Security-Policy')).toContain(`default-src 'self'`);
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('refuses a mutation to a console URL as well as a read', async () => {
    // A server action posts to the URL of the page that rendered its form.
    const response = await request('/admin/system', { method: 'POST' });
    expect(response.status).toBe(404);
  });

  it('resolves the role from the database on every request, never from a cache', async () => {
    await request('/admin');
    await request('/admin');
    expect(accountAccessCalls).toBe(2);
  });
});

describe('fail closed', () => {
  it('treats an unreadable role as not an operator', async () => {
    for (const path of CONSOLE_PATHS) {
      expect((await request(path, { role: 'error' })).status).toBe(404);
    }
  });

  /*
   * A session cookie that no longer resolves to a user is a signed-out visitor.
   * They get the refusal everybody else gets, before the role is ever asked for:
   * a redirect to sign-in would confirm that the path is real.
   */
  it('never serves the console to a request with no resolvable user', async () => {
    for (const path of CONSOLE_PATHS) {
      const response = await request(path, { signedIn: false });
      expect(`${path} -> ${response.status}`).toBe(`${path} -> 404`);
      expect(response.headers.get('location')).toBeNull();
    }
    expect(accountAccessCalls).toBe(0);
  });
});

describe('an operator', () => {
  it('is passed through to every console URL untouched once a factor is presented', async () => {
    for (const path of CONSOLE_PATHS) {
      const response = await request(path, { role: 'admin', aal: 'aal2' });
      expect(`${path} -> ${response.status}`).toBe(`${path} -> 200`);
      expect(response.headers.get('location')).toBeNull();
    }
  });
});

/*
 * The second factor, at the edge.
 *
 * This is the layer that stops a *stolen ordinary session* from opening the
 * console. Everything else in this product treats the session cookie as proof of
 * who is asking, which for a reader is fine — the blast radius is their own
 * portfolio. For an operator it is not, so the console additionally requires
 * that a second factor was used in this session, which a stolen cookie cannot
 * carry and cannot be upgraded to.
 *
 * What is asserted here is the shape of the requirement, including the two ways
 * it must NOT behave: it must not reach ordinary readers, and it must not lock
 * an operator out of the page where they would satisfy it.
 */
describe('an operator who has not presented a second factor', () => {
  it('is sent to the security page instead of the console', async () => {
    for (const path of CONSOLE_PATHS) {
      const response = await request(path, { role: 'admin', aal: 'aal1' });
      expect(`${path} -> ${response.status}`).toBe(`${path} -> 307`);
      expect(response.headers.get('location')).toBe(
        `https://portkheaw.app/admin/security?next=${encodeURIComponent(path)}`,
      );
    }
  });

  it('is sent there to enrol as well, when no factor exists yet', async () => {
    const response = await request('/admin', { role: 'admin', aal: 'aal1', enrolled: false });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/admin/security');
  });

  /*
   * A mutation is refused, never redirected. A server action posts to its own
   * page URL, and a 302 lets the browser follow it into a page render instead of
   * failing the write — which is the bypass a redirect-only gate leaves behind.
   */
  it('has a console mutation refused with a 403 rather than redirected', async () => {
    const response = await request('/admin/system', { role: 'admin', aal: 'aal1', method: 'POST' });
    expect(response.status).toBe(403);
    expect(response.headers.get('location')).toBeNull();
    expect(await bodyOf(response)).toContain('mfa-required');
  });

  it('can still reach the page that exists to satisfy the requirement', async () => {
    const response = await request('/admin/security', { role: 'admin', aal: 'aal1', enrolled: false });
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  /*
   * The requirement is an operator's, and nobody else's. A non-operator still
   * gets the bare 404 — they must never learn that a second factor is a thing
   * this product asks for, because that confirms the console exists.
   */
  it('is never imposed on an ordinary reader', async () => {
    const response = await request('/admin', { role: 'user', aal: 'aal1', enrolled: false });
    expect(response.status).toBe(404);

    for (const path of ['/portfolio', '/watchlist', '/settings', '/']) {
      const ordinary = await request(path, { role: 'user', aal: 'aal1', enrolled: false });
      expect(`${path} -> ${ordinary.status}`).toBe(`${path} -> 200`);
    }
  });
});

describe('everything that is not the console', () => {
  it('is left alone for an ordinary reader', async () => {
    for (const path of [
      '/', '/portfolio', '/watchlist', '/settings', '/settings/subscription',
      '/support', '/notifications', '/stock/AAPL', '/api/market/quote/AAPL',
    ]) {
      const response = await request(path);
      expect(`${path} -> ${response.status}`).toBe(`${path} -> 200`);
    }
  });

  it('does not spend a role lookup on a path outside the console', async () => {
    await request('/portfolio');
    expect(accountAccessCalls).toBe(0);
  });

  /*
   * Prefix matching is on a path segment. `/administrators` is somebody else's
   * route, not a console URL, and must not be refused as one.
   */
  it('does not mistake a lookalike path for the console', async () => {
    expect((await request('/administrators')).status).toBe(200);
    expect((await request('/adminx')).status).toBe(200);
  });
});

describe('the address the console is served from', () => {
  let base = '';

  beforeEach(async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'a-server-only-key');
    const { consoleBasePath } = await import('./src/lib/admin/console-address');
    base = await consoleBasePath();
  });

  it('carries a code that follows the key and does not contain it', async () => {
    const { consoleBasePath } = await import('./src/lib/admin/console-address');
    // Still under the prefix the platform firewall challenges.
    expect(base).toMatch(/^\/admin-[0-9a-f]{24}$/);
    expect(await consoleBasePath('another-key')).not.toBe(base);
    expect(await consoleBasePath('')).toBe('/admin');
  });

  it('serves an operator every console page', async () => {
    for (const path of [...CONSOLE_PATHS, '/admin/security']) {
      const response = await request(path.replace('/admin', base), { role: 'admin' });
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-rewrite')).toBe(`https://portkheaw.app${path}`);
      expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    }
  });

  it('forwards an operator from the plain path, query included', async () => {
    const response = await request('/admin/billing?q=abc', { role: 'admin' });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`https://portkheaw.app${base}/billing?q=abc`);
  });

  it('tells nobody else the address, whichever path they try', async () => {
    for (const path of ['/admin', '/admin/billing', base, `${base}/billing`]) {
      for (const caller of [{ signedIn: false }, { role: 'user' }, { role: 'error' }] as const) {
        const response = await request(path, caller);
        expect(response.status).toBe(404);
        expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
        expect(response.headers.get('x-middleware-rewrite')).toBeNull();
        expect([...response.headers].join() + await bodyOf(response)).not.toContain(base);
      }
    }
  });

  it('requires the second factor at the new address too', async () => {
    const page = await request(`${base}/system`, { role: 'admin', aal: 'aal1' });
    expect(page.headers.get('location')).toBe(`https://portkheaw.app${base}/security?next=%2Fadmin%2Fsystem`);
    const write = await request(`${base}/system`, { role: 'admin', aal: 'aal1', method: 'POST' });
    expect(write.status).toBe(403);
  });

  it('bounds requests to the new address as console traffic', async () => {
    let status = 0;
    for (let count = 0; count < 200 && status !== 429; count += 1) {
      status = (await request(base, { role: 'admin' })).status;
    }
    expect(status).toBe(429);
  });

  it('is recognised by the client without the client holding it', async () => {
    const { withoutConsoleCode } = await import('./src/lib/auth/paths');
    const { isNavItemActive } = await import('./src/config/navigation');
    const { parentPath } = await import('./src/lib/navigation/hierarchy');
    expect(withoutConsoleCode(`${base}/refunds/1`)).toBe('/admin/refunds/1');
    expect(withoutConsoleCode('/admin-other')).toBe('/admin-other');
    expect(isNavItemActive(`${base}/billing`, '/admin')).toBe(true);
    expect(parentPath(`${base}/refunds/1`)).toBe('/admin/refunds');
  });
});

describe('a console reopened with the device PIN', () => {
  const now = Math.floor(Date.now() / 1000);
  const HOUR = 3_600;

  async function visit(options: { factorAge: number; session?: string; unlockFor?: string; aal?: Assurance }) {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'a-server-only-key');
    const { ADMIN_UNLOCK_COOKIE, sealUnlock } = await import('./src/lib/security/admin-pin');
    const { consoleBasePath } = await import('./src/lib/admin/console-address');
    currentUser = { id: 'reader-1', factors: [{ id: 'factor-1', status: 'verified' }] };
    currentRole = 'admin';
    currentAal = options.aal ?? 'aal2';
    currentClaims = {
      session_id: options.session ?? 's1', amr: [{ method: 'totp', timestamp: now - options.factorAge }],
    };
    const cookie = options.unlockFor ? await sealUnlock('reader-1', options.unlockFor, now) : 'forged.value';
    const response = await middleware(new NextRequest(`https://portkheaw.app${await consoleBasePath()}/billing`, {
      headers: { cookie: `${ADMIN_UNLOCK_COOKIE}=${cookie}` },
    }));
    return response.status;
  }

  it('opens for the session that was unlocked, and for no other', async () => {
    expect(await visit({ factorAge: 13 * HOUR, unlockFor: 's1' })).toBe(200);
    expect(await visit({ factorAge: 13 * HOUR, unlockFor: 's1', session: 's2' })).toBe(307);
    expect(await visit({ factorAge: 13 * HOUR })).toBe(307);
  });

  it('never replaces the app: not without it, and not a month after it', async () => {
    expect(await visit({ factorAge: 0, unlockFor: 's1', aal: 'aal1' })).toBe(307);
    expect(await visit({ factorAge: 31 * 24 * HOUR, unlockFor: 's1' })).toBe(307);
  });
});
