import { describe, expect, it } from 'vitest';
import { normalizeCanonicalBars } from './canonical-bars';
import { readBar, volumeAverageLabel } from './bar-readout';
import { barDayKey, thaiBarDay } from './trading-day';

const DAY = 86_400;
const START = Date.UTC(2026, 0, 5) / 1_000;
const bars = (count: number, volume: (index: number) => number | null = () => 100) => normalizeCanonicalBars(
  Array.from({ length: count }, (_, index) => ({
    time: START + index * DAY, open: 100 + index, high: 102 + index, low: 99 + index, close: 100 + index, volume: volume(index),
  })),
);

describe('readBar', () => {
  it('reads the newest bar when nothing is pointed at, or when the bar has gone', () => {
    const data = bars(25);
    expect(readBar(data, null)?.bar.time).toBe(data[24].time);
    expect(readBar(data, 1)?.bar.time).toBe(data[24].time);
    expect(readBar(data, data[3].time)?.bar.time).toBe(data[3].time);
    expect(readBar([], null)).toBeNull();
  });

  it('measures the change from the previous close', () => {
    const data = bars(3);
    expect(readBar(data, data[1].time)?.changePct).toBeCloseTo(1, 10);
    expect(readBar(data, data[0].time)?.changePct).toBeNull();
  });

  it('compares volume with the 20 bars before it, never with itself', () => {
    const data = bars(22, (index) => (index === 21 ? 250 : 100));
    expect(readBar(data, null)?.volumeRatio).toBeCloseTo(2.5, 10);
  });

  it('gives no comparison without 20 reported volumes', () => {
    expect(readBar(bars(20), null)?.volumeRatio).toBeNull();
    expect(readBar(bars(25, (index) => (index === 10 ? null : 100)), null)?.volumeRatio).toBeNull();
    expect(readBar(bars(25, (index) => (index === 24 ? null : 100)), null)?.volumeRatio).toBeNull();
  });

  it('names the window after the bars on screen', () => {
    expect([volumeAverageLabel('1D'), volumeAverageLabel('Week'), volumeAverageLabel('5m')]).toEqual(['20 วัน', '20 สัปดาห์', '20 แท่ง']);
  });
});

describe('the day a bar belongs to', () => {
  it('is New York’s for a US bar, whether stamped at the open or at midnight', () => {
    expect(barDayKey(Date.parse('2026-12-16T14:30:00Z') / 1_000)).toBe('2026-12-16');
    expect(barDayKey(Date.parse('2026-12-14T05:00:00Z') / 1_000)).toBe('2026-12-14');
    // 19:30 in New York is already tomorrow in UTC and in Bangkok.
    expect(barDayKey(Date.parse('2026-12-17T00:30:00Z') / 1_000)).toBe('2026-12-16');
  });

  it('is UTC’s for a 24/7 daily bar stamped at 00:00 UTC', () => {
    expect(barDayKey(Date.parse('2026-12-16T00:00:00Z') / 1_000)).toBe('2026-12-16');
    expect(thaiBarDay(Date.parse('2026-12-16T00:00:00Z') / 1_000)).toBe('16 ธ.ค. 2569');
  });
});
