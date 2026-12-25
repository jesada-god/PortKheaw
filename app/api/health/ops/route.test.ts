import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyStore, healthyEvidence } from '@/src/lib/ops/fixtures';

const mocks = vi.hoisted(() => ({ evidence: vi.fn(), store: vi.fn() }));
vi.mock('@/src/lib/ops/live', () => ({ sharedEvidence: mocks.evidence }));
vi.mock('@/src/lib/ops/store', () => ({ readOpsStore: mocks.store }));
vi.mock('@/src/lib/supabase/admin', () => ({ createAdminClient: () => null }));

const ask = async () => {
  vi.resetModules();
  const response = await (await import('./route')).GET();
  return [response.status, await response.text()];
};
const OK = [200, '{"status":"ok"}'];
const PROBLEM = [503, '{"status":"problem"}'];

beforeEach(() => {
  mocks.evidence.mockReset().mockImplementation(async () => healthyEvidence(Date.now()));
  mocks.store.mockReset().mockResolvedValue(emptyStore());
});

describe('GET /api/health/ops', () => {
  it('answers with one word when all is well, and before the migration has run', async () => {
    expect(await ask()).toEqual(OK);
    mocks.store.mockResolvedValue(emptyStore({ state: 'missing' }));
    expect(await ask()).toEqual(OK);
  });
  it('reports a problem without saying what it is', async () => {
    mocks.evidence.mockImplementation(async () => healthyEvidence(Date.now(), { db: { ok: false, ms: null } }));
    expect(await ask()).toEqual(PROBLEM);
    mocks.evidence.mockImplementation(async () => healthyEvidence(Date.now(), { pay: { enabled: true, lastAt: 1, lastFailed: false, retrying: 0, deadLetters: 1 } }));
    expect(await ask()).toEqual(PROBLEM);
    mocks.evidence.mockRejectedValue(new Error('postgres://secret'));
    expect(await ask()).toEqual(PROBLEM);
  });
});
