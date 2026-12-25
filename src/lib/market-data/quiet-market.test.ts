import { describe, expect, it } from 'vitest';
import { usQuoteFreshMs } from './quiet-market';

const LONG = 15 * 60_000;
describe('usQuoteFreshMs', () => {
  it.each([
    ['regular session', '2026-12-28T15:00:00Z', 15_000],
    ['pre-market', '2026-12-28T10:00:00Z', 15_000],
    ['after hours', '2026-12-28T23:00:00Z', 15_000],
    ['just after the after-hours close', '2026-12-29T01:10:00Z', 15_000],
    ['overnight', '2026-12-29T04:00:00Z', LONG],
    ['ten minutes before pre-market', '2026-12-29T08:50:00Z', 15_000],
    ['weekend', '2026-12-27T15:00:00Z', LONG],
    ['Christmas Day', '2026-12-25T15:00:00Z', LONG],
  ])('%s', (_name, now, expected) => {
    expect(usQuoteFreshMs(15_000, new Date(now))).toBe(expected);
  });
});
