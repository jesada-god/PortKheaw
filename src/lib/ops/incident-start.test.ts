import { describe, expect, it } from 'vitest';
import { emptyStore, eventRow, healthyEvidence, MIN, minuteRow, OPEN_AT } from './fixtures';
import { evaluateOps } from './health';
import { incidentStart } from './incident-start';
import type { OpsEvidence, OpsServiceId, OpsStoreData } from './types';

const ago = (minutes: number) => OPEN_AT - minutes * MIN;
function start(id: OpsServiceId, store: Partial<OpsStoreData>, evidence: Partial<OpsEvidence> = {}) {
  const seen = { store: emptyStore(store), evidence: healthyEvidence(OPEN_AT, evidence), now: OPEN_AT };
  const state = evaluateOps(seen).services.find((one) => one.id === id)!;
  expect(state.cause).toBe('root');
  return incidentStart(state, seen);
}
const run = (minutes: number, status: 'ok' | 'failed', job: 'news' | 'valuation' = 'valuation') =>
  ({ job, startedAt: ago(minutes), finishedAt: ago(minutes) + 1_000, status, ms: 1_000, code: null });

describe('when the trouble began', () => {
  it('is the first failure since things last worked', () => {
    const recent = [
      ...[1, 4, 9].map((m) => eventRow('chart', 'failed', ago(m))),
      eventRow('chart', 'ok', ago(10)), eventRow('chart', 'failed', ago(12)),
      ...[20, 21, 22].map((m) => eventRow('chart', 'ok', ago(m))), eventRow('chart', 'failed', ago(40)),
    ];
    expect(start('chart', { recent })).toBe(ago(12));
  });
  it('goes back through the counts when the rows run out', () => {
    const recent = [1, 2, 3].map((m) => eventRow('chart', 'failed', ago(m)));
    const minutes = [
      minuteRow('chart', ago(2), { failed: 9 }), minuteRow('chart', ago(18), { failed: 9 }),
      minuteRow('chart', ago(25), { ok: 9 }), minuteRow('chart', ago(30), { failed: 1 }),
    ];
    expect(start('chart', { recent, minutes })).toBe(ago(18));
  });
  it('is the first empty round for a news feed that answers with nothing', () => {
    const recent = [5, 20, 35].map((m) => eventRow('news', 'empty', ago(m), { stage: 'fetch' }));
    expect(start('news', { recent: [...recent, ...[50, 65, 80].map((m) => eventRow('news', 'ok', ago(m), { stage: 'fetch' }))] })).toBe(ago(35));
  });
  it('is the first failed run of a job, or the round that never came', () => {
    expect(start('cron', { jobs: [run(3, 'failed'), run(13, 'failed'), run(23, 'ok')] })).toBe(ago(13));
    expect(start('cron', { jobs: [run(50, 'ok')] })).toBe(ago(40));
  });
  it('is not guessed when the evidence does not say', () => {
    expect(start('db', {}, { db: { ok: false, ms: null } })).toBeNull();
    expect(start('pay', {}, { pay: { enabled: true, lastAt: ago(5), lastFailed: false, retrying: 0, deadLetters: 1 } })).toBeNull();
  });
});
