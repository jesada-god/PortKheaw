import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyStore, healthyEvidence } from './fixtures';

const mocks = vi.hoisted(() => ({ evidence: vi.fn(), rpc: vi.fn() }));
vi.mock('./evidence', () => ({ readOpsEvidence: mocks.evidence }));

import { quotaFullAt } from './allowance';
import { forgetEvidence, loadOpsLive } from './live';
import { parseOpsSnapshot, readOpsStore } from './store';

const client = { rpc: (...args: unknown[]) => ({ abortSignal: () => mocks.rpc(...args) }) } as never;
beforeEach(() => {
  forgetEvidence();
  mocks.evidence.mockReset().mockImplementation(async () => healthyEvidence(Date.now()));
  mocks.rpc.mockReset().mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
});

describe('the live view', () => {
  it('works before the migration has run, and says what is unmeasured', async () => {
    const view = await loadOpsLive(client, null);
    expect(view.store).toBe('missing');
    expect(view.events).toEqual([]);
    expect(view.report.services.find((state) => state.id === 'price')).toMatchObject({ level: 'none', headline: 'ยังไม่มีข้อมูล' });
    expect(view.report.services.find((state) => state.id === 'cron')!.level).toBe('ok');
    expect(view.jobs).toMatchObject([{ job: 'alerts', status: 'ok' }]);
  });
  it('tells a store that is down from one that is not there', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '57014' } });
    expect((await readOpsStore({ client, as: 'operator' })).state).toBe('unavailable');
    mocks.rpc.mockRejectedValue(new Error('fetch failed'));
    expect((await loadOpsLive(client, null)).store).toBe('unavailable');
  });
  it('reads the product’s tables once for several looks', async () => {
    await loadOpsLive(client, null); await loadOpsLive(client, 5);
    expect(mocks.evidence).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenLastCalledWith('admin_ops_snapshot', { p_after: 5 });
  });
  it('distrusts an answer of another shape', () => {
    expect(parseOpsSnapshot({ last_id: 'x' })).toEqual(emptyStore({ state: 'unavailable' }));
  });
});

it('estimates when the allowance runs out, only when it will', () => {
  const noon = Date.parse('2026-12-16T12:00:00Z');
  expect(quotaFullAt(150, 200, noon)).toBe(Date.parse('2026-12-16T16:00:00Z'));
  expect(quotaFullAt(50, 200, noon)).toBeNull();
  expect(quotaFullAt(200, 200, noon)).toBeNull();
});
