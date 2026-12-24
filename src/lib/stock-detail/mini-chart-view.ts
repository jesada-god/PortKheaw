export interface MiniChartPoint {
  /** Exchange trading date, `YYYY-MM-DD`. */
  date: string;
  close: number;
}

/**
 * The closes with the header's own price as the newest point, so the line always
 * ends at the number printed above it. `null` when there is no line to draw.
 */
export function endAtPrice(
  points: readonly MiniChartPoint[] | null,
  price: number | null,
  tradingDate: string | null,
): { points: MiniChartPoint[]; changePercent: number } | null {
  if (!points) return null;
  const usable = price !== null && Number.isFinite(price) && price > 0 && tradingDate !== null;
  const line = usable
    ? [...points.filter((point) => point.date < tradingDate), { date: tradingDate, close: price }]
    : [...points];
  const first = line[0];
  const last = line.at(-1);
  // Fewer than five sessions is a new listing, not a trend.
  if (line.length < 5 || !first || !last) return null;
  return { points: line, changePercent: (last.close / first.close - 1) * 100 };
}
