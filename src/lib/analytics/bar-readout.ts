/**
 * What the strip above the chart says about one bar. Always the traded prices,
 * whatever form the bar is drawn in.
 */

import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import type { CanonicalBar } from './canonical-bars';

export const VOLUME_AVERAGE_BARS = 20;

export interface BarReadout {
  bar: CanonicalBar;
  /** % from the previous close; `null` on the first bar. */
  changePct: number | null;
  /** This bar's volume ÷ the average of the 20 bars before it. */
  volumeRatio: number | null;
}

/** The bar at `time`, or the newest one when nothing (or something gone) is pointed at. */
export function readBar(bars: readonly CanonicalBar[], time: number | null): BarReadout | null {
  if (!bars.length) return null;
  const found = time == null ? -1 : bars.findIndex((bar) => bar.time === time);
  const index = found >= 0 ? found : bars.length - 1;
  const bar = bars[index];
  const previous = bars[index - 1];
  const window = bars.slice(Math.max(0, index - VOLUME_AVERAGE_BARS), index);
  // A gap in the provider's volume would quietly change what "20" means.
  const complete = window.length === VOLUME_AVERAGE_BARS && window.every((item) => item.volume != null);
  const average = complete ? window.reduce((sum, item) => sum + item.volume!, 0) / VOLUME_AVERAGE_BARS : 0;
  return {
    bar,
    changePct: previous && previous.close > 0 ? ((bar.close - previous.close) / previous.close) * 100 : null,
    volumeRatio: bar.volume != null && average > 0 ? bar.volume / average : null,
  };
}

export function volumeAverageLabel(interval: CandleInterval): string {
  if (interval === '1D') return `${VOLUME_AVERAGE_BARS} วัน`;
  if (interval === 'Week') return `${VOLUME_AVERAGE_BARS} สัปดาห์`;
  return `${VOLUME_AVERAGE_BARS} แท่ง`;
}
