/**
 * Supply/Demand zones → chart overlay.
 *
 * Pure on purpose: which boxes are drawn, how opaque, which edge is stroked and
 * what each label reads are decided here and asserted in tests. The primitive
 * only maps prices to pixels. Labels are emitted as `drawLine: false` overlay
 * lines on the right edge so they share the EMA/price collision column instead
 * of printing on top of it.
 */

import type { BandSpec, LineSpec } from '@/src/lib/analytics/institutional-sr/overlay-spec';
import type { SRZone, ZoneRole, ZoneTradePlan } from '@/src/lib/analytics/supply-demand';
import { formatPrice } from '@/src/utils/format';

const ROLE_RGB: Record<ZoneRole, string> = {
  supply: '220, 38, 38',
  demand: '22, 163, 74',
  active: '217, 119, 6',
};

const ACTIVE_LABEL_COLOR = '#d97706';
const HIGHLIGHT_BOOST = 0.12;

/**
 * Every zone is drawn at the same opacity. A walk-forward backtest (50 US
 * stocks, holdout tickers × 2022+, matched random-day null) found the 0–100
 * confluence score does not separate zones that hold from zones that fail, so
 * the chart must not imply that a darker box is a stronger one.
 */
export const ZONE_OPACITY = 0.14;

/** Short one-line label: `R-Zone 1 · 144.85–150.59`. */
export function zoneChartLabel(zone: SRZone, options: { precision: number; scale?: number }): string {
  const name = zone.role === 'supply' ? `R-Zone ${zone.rank}` : zone.role === 'demand' ? `S-Zone ${zone.rank}` : 'In-Zone';
  const price = (value: number) => formatPrice(value * (options.scale ?? 1), { precision: options.precision });
  const range = `${price(zone.low)}–${price(zone.high)}`;
  return [name, range, zone.isFlipped ? 'FLIP' : null].filter(Boolean).join(' · ');
}

export interface ZoneOverlayInput {
  zones: readonly SRZone[];
  highlightedId: string | null;
  precision: number;
  /** Shown price ÷ chart price. Changes the text, never where anything is drawn. */
  scale?: number;
  colors: { negative: string; positive: string };
}

export function buildZoneOverlay(input: ZoneOverlayInput): { bands: BandSpec[]; labels: LineSpec[] } {
  const bands: BandSpec[] = [];
  const labels: LineSpec[] = [];
  for (const zone of input.zones) {
    const highlighted = zone.id === input.highlightedId;
    const dimmed = input.highlightedId != null && !highlighted;
    const opacity = highlighted ? ZONE_OPACITY + HIGHLIGHT_BOOST : dimmed ? ZONE_OPACITY * 0.6 : ZONE_OPACITY;
    const rgb = ROLE_RGB[zone.role];
    bands.push({
      id: `zone-${zone.id}`,
      low: zone.low,
      high: zone.high,
      fill: `rgba(${rgb}, ${Number(opacity.toFixed(3))})`,
      border: `rgba(${rgb}, ${highlighted ? 0.95 : 0.7})`,
      label: '',
      labelColor: '',
      // Only the edge facing price: the bottom of supply, the top of demand.
      edges: highlighted ? 'all' : zone.role === 'supply' ? 'bottom' : zone.role === 'demand' ? 'top' : 'top-bottom',
    });
    const labelColor = zone.role === 'supply' ? input.colors.negative : zone.role === 'demand' ? input.colors.positive : ACTIVE_LABEL_COLOR;
    labels.push({
      id: `zone-label-${zone.id}`,
      price: zone.mid,
      color: labelColor,
      label: zoneChartLabel(zone, { precision: input.precision, scale: input.scale }),
      dashed: false,
      side: 'right',
      drawLine: false,
    });
  }
  return { bands, labels };
}

/**
 * Entry / stop / target lines for the zone trade plan. Dashed and labelled on
 * the LEFT edge, so they never compete with the zone labels on the right.
 */
export function buildPlanOverlay(
  plan: ZoneTradePlan | null,
  options: { precision: number; scale?: number; colors: { negative: string; positive: string } },
): LineSpec[] {
  if (!plan || plan.status !== 'ready') return [];
  const price = (value: number) => formatPrice(value * (options.scale ?? 1), { precision: options.precision });
  return [
    { id: 'plan-entry', price: plan.entry, color: ACTIVE_LABEL_COLOR, label: `Entry ${price(plan.entry)}`, dashed: true, side: 'left' },
    { id: 'plan-stop', price: plan.stop, color: options.colors.negative, label: `SL ${price(plan.stop)}`, dashed: true, side: 'left' },
    ...plan.targets.map((target, index): LineSpec => ({
      id: `plan-target-${index + 1}`,
      price: target.price,
      color: options.colors.positive,
      label: `TP${index + 1} ${price(target.price)} · 1:${target.rr.toFixed(1)}`,
      dashed: true,
      side: 'left',
    })),
  ];
}
