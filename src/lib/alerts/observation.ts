import type { OverviewPrice } from '@/src/lib/overview/types';

export interface TargetObservation {
  price: number;
  /** Null when it is not known. Never 0: "no change" is a reading. */
  changePercent: number | null;
  observedAt: string;
  session: 'regular' | 'pre-market' | 'after-hours';
  source: string;
}

/**
 * Whether there is enough to judge an alert at all.
 *
 * A percentage alert with no percentage is NOT EVALUATED. Sending 0 would read
 * as "back under the threshold", re-arm the crossing edge, and notify the reader
 * a second time about the same move once the figure returned.
 */
export function canEvaluateAlert(
  condition: string,
  observation: TargetObservation | null,
): observation is TargetObservation {
  if (!observation) return false;
  const needsPercent = condition === 'percent_change_up' || condition === 'percent_change_down';
  return !needsPercent || observation.changePercent !== null;
}

export function targetObservation(price: OverviewPrice): TargetObservation | null {
  if (
    price.price === null
    || !Number.isFinite(price.price)
    || price.price <= 0
    || !price.asOf
    || price.status === 'unavailable'
    || price.freshness?.status === 'stale'
    || price.freshness?.status === 'unavailable'
  ) return null;
  const session = price.session === 'REGULAR'
    ? 'regular'
    : price.session === 'PRE'
      ? 'pre-market'
      : price.session === 'POST'
        ? 'after-hours'
        : null;
  if (!session) return null;
  return {
    price: price.price,
    changePercent: price.changePercent,
    observedAt: price.asOf,
    session,
    source: price.source ?? 'canonical-market-snapshot',
  };
}
