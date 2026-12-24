/**
 * One line on where price stands, by fixed rules over the bars on screen. It
 * restates the chart; it does not judge it, and no model writes it.
 */

import type { CanonicalBar } from './canonical-bars';
import { emaSeries } from './chart-indicators';

const PERIODS = [20, 50, 200] as const;
/** Closer than this, in %, "above" and "below" are noise. */
const NEAR_PCT = 0.5;

function describe(price: number, period: number, ema: number): string {
  const pct = ((price - ema) / ema) * 100;
  if (Math.abs(pct) < NEAR_PCT) return `ใกล้ EMA ${period}`;
  const size = Math.abs(pct) >= 10 ? Math.abs(pct).toFixed(0) : Math.abs(pct).toFixed(1);
  return `${pct > 0 ? 'สูงกว่า' : 'ต่ำกว่า'} EMA ${period} อยู่ ${size}%`;
}

/** `null` when there are too few bars for any average. */
export function chartSummary(bars: readonly CanonicalBar[], price: number | null): string | null {
  if (price == null || !(price > 0)) return null;
  const parts = PERIODS.flatMap((period) => {
    const series = emaSeries(bars, period);
    const ema = series.status === 'available' ? series.points.at(-1)?.value : undefined;
    return ema && ema > 0 ? [describe(price, period, ema)] : [];
  });
  return parts.length ? parts.join(' · ') : null;
}
