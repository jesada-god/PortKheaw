/**
 * The chart's in-pane label layer.
 *
 * lightweight-charts prints a price line's label beside the price scale, on top
 * of the newest candles. So the text is described here instead, as overlay lines
 * whose stroke is owned elsewhere (`drawLine: false`), hugging the LEFT edge.
 * Nothing in this layer may sit on the right: that is where the latest bar is.
 *
 * EMA values are not labels at all. They are read in the strip above the chart
 * (`ChartReadout`), next to the prices of the same bar.
 */

import type { LineSpec } from '@/src/lib/analytics/institutional-sr/overlay-spec';
import type { IndicatorPoint } from '@/src/lib/analytics/chart-indicators';
import { formatPrice } from '@/src/utils/format';

/** Two spaces read as a column gap in a proportional font without a separator glyph. */
const NAME_VALUE_GAP = '  ';

export interface ChartPriceLineSpec {
  id: string;
  price: number;
  color: string;
  /** Text of the in-pane label; empty for a line the price scale already names. */
  title: string;
  dashed?: boolean;
  width?: 1 | 2 | 3 | 4;
  /** Text colour, when the stroke itself is drawn translucent. */
  labelColor?: string;
  /** Whether the price also gets a chip on the right price scale. */
  axisLabel?: boolean;
}

export interface EmaLineSpec {
  id: string;
  label: string;
  color: string;
  points: readonly IndicatorPoint[];
}

export interface ChartLabelInput {
  priceLines: readonly ChartPriceLineSpec[];
  /** The chart's own price precision, so a label never invents digits. */
  pricePrecision: number;
  /** Shown price ÷ chart price: 1, or the exchange rate. Text only. */
  priceScale?: number;
}

function labelText(name: string, price: number, precision: number): string {
  return `${name}${NAME_VALUE_GAP}${formatPrice(price, { precision })}`;
}

/** One left-edge label per titled price line. */
export function priceLineLabels(lines: readonly ChartPriceLineSpec[], precision: number, scale = 1): LineSpec[] {
  return lines.flatMap((line) => {
    if (!line.title || !Number.isFinite(line.price)) return [];
    return [{
      id: line.id,
      price: line.price,
      color: line.color,
      labelColor: line.labelColor ?? line.color,
      label: labelText(line.title, line.price * scale, precision),
      dashed: false,
      side: 'left' as const,
      drawLine: false,
    }];
  });
}

export function buildChartLabelLines(input: ChartLabelInput): LineSpec[] {
  return priceLineLabels(input.priceLines, input.pricePrecision, input.priceScale);
}
