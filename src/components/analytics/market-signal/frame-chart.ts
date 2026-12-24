import type { MiniChartPoint } from '@/src/lib/stock-detail/mini-chart-view';

export const CHART_HEIGHT = 240;
/** Kept clear above and below for the two edge labels; the line never enters it. */
export const LABEL_STRIP = 40;
/** Extra room between a price outside the frame and that strip. */
const OUTSIDE_GAP = 14;
const FLAT_LABEL = { width: 76, height: 22 } as const;

/**
 * The closes up to the bar the frame was judged on, ending at that bar's close.
 *
 * `null` when the two sources disagree about the same day: a line that ends
 * somewhere other than the judged close would be a second, conflicting price.
 */
export function frameCloses(
  points: readonly MiniChartPoint[] | null,
  referenceDate: string,
  referenceClose: number,
): number[] | null {
  if (!points || !(referenceClose > 0)) return null;
  const day = referenceDate.slice(0, 10);
  const same = points.find((point) => point.date === day);
  if (same && Math.abs(same.close / referenceClose - 1) > 0.005) return null;
  const earlier = points.filter((point) => point.date < day && point.close > 0).map((point) => point.close);
  return earlier.length < 4 ? null : [...earlier, referenceClose];
}

export interface FrameChartLayout {
  upperY: number;
  lowerY: number;
  lastY: number;
  /** Line points: x as a 0–1 share of the plot, y in px. */
  points: Array<{ x: number; y: number }>;
  /** Top-left of "ยังไม่ชัด": x as a share of the plot. `null` when no spot is clear of the line. */
  flatLabel: { x: number; y: number } | null;
  /** The last price sits above or below its own dashed line. */
  priceAbove: boolean;
}

/** One linear price scale for the edges, the line and the last close. */
export function layoutFrameChart({ closes, lower, upper, last, plotWidths = [230, 660] }: {
  closes: readonly number[];
  lower: number;
  upper: number;
  last: number;
  /** Narrowest and widest line area in px, for keeping the label off the line. */
  plotWidths?: readonly number[];
}): FrameChartLayout {
  const all = closes.length ? closes : [last];
  const high = Math.max(upper, last, ...all);
  const low = Math.min(lower, last, ...all);
  const top = LABEL_STRIP + (high > upper ? OUTSIDE_GAP : 0);
  const bottom = CHART_HEIGHT - LABEL_STRIP - (low < lower ? OUTSIDE_GAP : 0);
  const y = (price: number) => top + ((high - price) / (high - low)) * (bottom - top);
  const points = closes.map((close, index) => ({ x: closes.length < 2 ? 1 : index / (closes.length - 1), y: y(close) }));
  const upperY = y(upper);
  const lowerY = y(lower);
  const lastY = y(last);

  let flatLabel: FrameChartLayout['flatLabel'] = null;
  if (lowerY - upperY >= FLAT_LABEL.height + 8) {
    let best = 5;
    for (const labelY of [lowerY - FLAT_LABEL.height - 4, upperY + 4, (upperY + lowerY - FLAT_LABEL.height) / 2]) {
      for (const x of [0.05, 0.3, 0.55]) {
        const clearance = Math.min(...plotWidths.map((width) => (
          gapToLine(points, x - 4 / width, x + (FLAT_LABEL.width + 4) / width, labelY, labelY + FLAT_LABEL.height)
        )));
        if (clearance > best) { best = clearance; flatLabel = { x, y: labelY }; }
      }
    }
  }
  return { upperY, lowerY, lastY, points, flatLabel, priceAbove: lastY - 30 > LABEL_STRIP };
}

/** Smallest vertical gap between a box and the line where they share an x; 0 when they touch. */
function gapToLine(points: ReadonlyArray<{ x: number; y: number }>, left: number, right: number, top: number, bottom: number): number {
  let gap = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    if (b.x < left || a.x > right) continue;
    const at = (x: number) => a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
    const start = at(Math.max(left, a.x));
    const end = at(Math.min(right, b.x));
    const high = Math.min(start, end);
    const low = Math.max(start, end);
    gap = Math.min(gap, low < top ? top - low : high > bottom ? high - bottom : 0);
  }
  return gap;
}

/** `$161.96`, `฿5,161.96`, or the bare code after the number for anything else. */
export function shortMoney(value: number, currency: string | null): string {
  const decimals = Math.abs(value) >= 1 ? 2 : 4;
  const number = value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  if (currency === 'USD') return `$${number}`;
  if (currency === 'THB') return `฿${number}`;
  return currency ? `${number} ${currency}` : number;
}
