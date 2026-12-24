import type { MarketSignalResult } from '@/src/lib/analytics/market-signal/types';

const PRICE_METRICS = [
  'close', 'ema20', 'ema50', 'ema200', 'macd', 'macdSignal', 'macdHistogram', 'atr14',
  'bollingerUpper', 'bollingerMiddle', 'bollingerLower', 'keltnerUpper', 'keltnerMiddle', 'keltnerLower',
  'nearestSupport', 'nearestResistance',
] as const;

/**
 * The signal in the currency and on the day the page is showing.
 *
 * Every price on the card is linear in the exchange rate, so converting the
 * payload once keeps each sentence, label and bar position consistent. Ratios,
 * percentages and distances counted in ATR do not move.
 */
export function presentSignal(
  result: MarketSignalResult,
  priceScale: number,
  daysToEarnings: number | null,
): MarketSignalResult {
  const gate = result.gate && daysToEarnings !== null && daysToEarnings >= 0 && result.gate.daysToEarnings !== null
    ? { ...result.gate, daysToEarnings } : result.gate;
  const base = gate ? { ...result, gate } : result;
  if (priceScale === 1) return base;

  const scale = (value: number | null) => value === null ? null : value * priceScale;
  const metrics = { ...base.metrics };
  for (const key of PRICE_METRICS) metrics[key] = scale(metrics[key]);
  const { zones, actionable } = base;
  return {
    ...base,
    metrics,
    ...(zones ? {
      zones: {
        ...zones,
        support: zones.support * priceScale,
        resistance: zones.resistance * priceScale,
        upperTrigger: zones.upperTrigger * priceScale,
        lowerTrigger: zones.lowerTrigger * priceScale,
        upperDistance: zones.upperDistance * priceScale,
        lowerDistance: zones.lowerDistance * priceScale,
        referenceClose: zones.referenceClose * priceScale,
      },
    } : {}),
    ...(actionable ? {
      actionable: { ...actionable, invalidation: scale(actionable.invalidation), target: scale(actionable.target) },
    } : {}),
  };
}
