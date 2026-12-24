import type { ZoneTradePlan } from '@/src/lib/analytics/supply-demand';

/**
 * Writing zone prices in the currency the reader chose.
 *
 * Applied to what is already calculated: percentages and reward-to-risk are the
 * same in any currency, so only the prices change.
 */
export function scaleRow<Row extends { low: number; high: number }>(row: Row, scale: number): Row {
  return scale === 1 ? row : { ...row, low: row.low * scale, high: row.high * scale };
}

export function scalePlan(plan: ZoneTradePlan, scale: number): ZoneTradePlan {
  if (scale === 1 || plan.status !== 'ready') return plan;
  return {
    ...plan,
    entryZone: scaleRow(plan.entryZone, scale),
    entry: plan.entry * scale,
    stop: plan.stop * scale,
    targets: plan.targets.map((target) => ({ ...target, price: target.price * scale })),
    holder: {
      ...plan.holder,
      takeProfit: plan.holder.takeProfit * scale,
      cutBelow: plan.holder.cutBelow * scale,
    },
  };
}

/** `$1,234.50`; four decimals under 1, where two would hide the move. */
export function money(value: number, currency: string): string {
  const digits = value > 0 && value < 1 ? 4 : 2;
  return `${currency}${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** `18%`; one decimal below 1%, where a whole number would say nothing. */
export function distanceText(percent: number): string {
  const size = Math.abs(percent);
  return `${size >= 1 ? Math.round(size) : size.toFixed(1)}%`;
}
