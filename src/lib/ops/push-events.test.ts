import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ deliver: vi.fn(), record: vi.fn() }));
vi.mock('@/src/lib/push/service', () => ({ deliverPendingPushes: mocks.deliver }));
vi.mock('./record', () => ({ recordOpsEvent: mocks.record }));
import { deliverWatchedPushes } from './push-events';

const client = {} as Parameters<typeof deliverWatchedPushes>[0];
const round = async (summary: object) => { mocks.deliver.mockResolvedValue({ sent: 0, failed: 0, retried: 0, ...summary }); await deliverWatchedPushes(client); };
const written = () => mocks.record.mock.calls.map(([event]) => `${event.service}/${event.stage} ${event.status} ${event.code}`);
beforeEach(() => { mocks.deliver.mockReset(); mocks.record.mockReset(); });

describe('sending to phones', () => {
  it('writes nothing when nothing was waiting', async () => {
    await round({});
    expect(written()).toEqual([]);
  });
  it('calls it a failure only when nothing arrived anywhere', async () => {
    await round({ sent: 4, failed: 3 });
    await round({ failed: 1 });
    await round({ failed: 2, retried: 1 });
    expect(written()).toEqual(['cron/push ok null', 'cron/push ok null', 'cron/push failed push_refused']);
  });
  it('writes a broken outbox down and passes the error on', async () => {
    mocks.deliver.mockRejectedValue(new Error('down'));
    await expect(deliverWatchedPushes(client)).rejects.toThrow('down');
    expect(written()).toEqual(['cron/push failed push_failed']);
  });
});
