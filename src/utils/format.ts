export const formatPercent = (value: number) => {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
};

/** Whether a value would be written as nothing but zeros. */
export function roundsToZero(value: number, digits = 2): boolean {
  return Number(value.toFixed(digits)) === 0;
}

/** A change as it is written: `+1.20%`, `-0.35%`, and `0.00%` with no sign once it rounds to nothing. */
export function formatSignedPercent(value: number): string {
  return roundsToZero(value) ? '0.00%' : formatPercent(value);
}

export type PriceDisplayMode = 'standard' | 'compact';

export const formatNumber = (
  value: number,
  options: { mode?: PriceDisplayMode; precision?: number } = {},
) => {
  const precision = options.mode === 'compact'
    ? 2
    : Math.min(8, Math.max(0, options.precision ?? 2));
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  }).format(value);
};

/**
 * Presentation-only stock price formatting. `compact` is reserved for headline
 * prices; calculations and chart series retain their original numeric precision.
 */
export const formatPrice = (
  value: number,
  options: { mode?: PriceDisplayMode; precision?: number } = {},
) => formatNumber(value, options);

export const formatCompact = (value: number) => {
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value);
};
