// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { TickMarkType, type Time } from 'lightweight-charts';
import { NewYorkTimeScale, chartTimeOptions } from './chart-time';

const at = (iso: string) => Date.parse(iso) / 1_000;

/** The weight the library gives each bar's mark; 50 and up starts a new day. */
function weights(times: string[], intraday: boolean): number[] {
  const scale = new NewYorkTimeScale();
  scale.intraday = intraday;
  const points = times.map((iso) => ({ timeWeight: 0, time: scale.convertHorzItemToInternal(at(iso) as Time), originalTime: at(iso) }));
  scale.fillWeightsForPoints(points as never, 0);
  return points.map((point) => point.timeWeight);
}

it('starts a new day at New York’s midnight, not at UTC’s', () => {
  // 18:00, 19:00 (00:00 UTC) and 04:00 the next morning in New York.
  const evening = ['2026-12-15T22:00:00Z', '2026-12-15T23:00:00Z', '2026-12-16T00:00:00Z', '2026-12-16T09:00:00Z'];
  const [, , midnightUtc, morning] = weights(evening, true);
  expect(midnightUtc).toBeLessThan(50);
  expect(morning).toBeGreaterThanOrEqual(50);
});

it('leaves daily bars to their own stamp', () => {
  expect(weights(['2026-12-15T00:00:00Z', '2026-12-16T00:00:00Z'], false)[1]).toBeGreaterThanOrEqual(50);
});

it('labels an intraday chart in New York time, summer and winter', () => {
  const { timeScale, localization } = chartTimeOptions(true);
  const tick = (iso: string, type: TickMarkType) => timeScale.tickMarkFormatter(at(iso) as Time, type);
  expect(tick('2026-12-16T14:30:00Z', TickMarkType.Time)).toBe('09:30');
  expect(tick('2026-07-15T13:30:00Z', TickMarkType.Time)).toBe('09:30');
  expect(tick('2026-12-16T00:00:00Z', TickMarkType.DayOfMonth)).toBe('15 ธ.ค.');
  expect(localization.timeFormatter(at('2026-12-16T00:00:00Z') as Time)).toBe('15 ธ.ค. 2569 19:00');
});

it('gives a daily bar its date alone', () => {
  const { timeScale, localization } = chartTimeOptions(false);
  const tick = (iso: string, type: TickMarkType) => timeScale.tickMarkFormatter(at(iso) as Time, type);
  // In Thai whatever the browser speaks, and never a day without its month.
  expect(tick('2026-12-16T05:00:00Z', TickMarkType.DayOfMonth)).toBe('16 ธ.ค.');
  expect(tick('2026-10-01T04:00:00Z', TickMarkType.Month)).toBe('ต.ค.');
  expect(tick('2027-01-04T05:00:00Z', TickMarkType.Year)).toBe('2570');
  expect(chartTimeOptions(false, true).timeScale.tickMarkFormatter(at('2027-01-04T05:00:00Z') as Time, TickMarkType.Year)).toBe('2027');
  expect(localization.timeFormatter(at('2026-12-16T05:00:00Z') as Time)).toBe('16 ธ.ค. 2569');
});
