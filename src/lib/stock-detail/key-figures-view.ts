/**
 * Yearly and per-share figures for the Overview tab, in the listing's own
 * currency. `null` means no source gave the value, and its cell is not drawn.
 */
export interface StockKeyFigures {
  yearLow: number | null;
  yearHigh: number | null;
  /** Trailing twelve months. Absent for a company that lost money. */
  trailingPe: number | null;
  /** Trailing twelve months, per share. Negative is a real reading. */
  trailingEps: number | null;
  /** Shares a day over the last three months. */
  averageVolume: number | null;
  /** Percent, e.g. `0.73`. Absent when nothing is paid. */
  dividendYieldPercent: number | null;
}

export interface YearRange {
  low: number;
  high: number;
  /** Where the price stands between the two, 0–100. */
  position: number;
  /** How far the price is under the high, in percent of the high. */
  belowHighPercent: number;
}

/**
 * The 52-week range with the page's own price on it.
 *
 * The supplier's range is minutes old, so a price that has just gone past either
 * end moves that end: a marker outside its own bar would be a wrong picture.
 */
export function resolveYearRange(
  figures: Pick<StockKeyFigures, 'yearLow' | 'yearHigh'> | null,
  price: number | null,
): YearRange | null {
  if (!figures || figures.yearLow === null || figures.yearHigh === null) return null;
  if (price === null || !Number.isFinite(price) || price <= 0) return null;
  const low = Math.min(figures.yearLow, price);
  const high = Math.max(figures.yearHigh, price);
  if (!(low > 0) || !(high > low)) return null;
  return {
    low,
    high,
    position: (price - low) / (high - low) * 100,
    belowHighPercent: (high - price) / high * 100,
  };
}
