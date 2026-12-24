/**
 * "Tell me when price reaches this zone", as one ordinary price alert.
 *
 * The rule sits on the edge facing the price, and the existing sweep already
 * fires once per crossing: it stays quiet while price is inside, and is ready
 * again once price has left.
 */

import type { ZoneRole } from '@/src/lib/analytics/supply-demand';

interface ZoneEdges { role: ZoneRole; low: number; high: number }
interface PriceRule { condition: 'above' | 'below'; targetValue: number; enabled: boolean }

/** Quiet for this long after firing, so a price sitting on the edge is one message. */
export const ZONE_ALERT_COOLDOWN_MINUTES = 60;

/** `null` while price is inside: there is no entry left to wait for. */
export function zoneAlertRule(zone: ZoneEdges): { condition: 'above' | 'below'; targetValue: number } | null {
  if (zone.role === 'active') return null;
  // Rounded into the zone, so the alert never fires a cent before price is in it.
  const rounded = zone.role === 'demand' ? Math.floor(zone.high * 100 + 1e-6) / 100 : Math.ceil(zone.low * 100 - 1e-6) / 100;
  const edge = zone.role === 'demand' ? zone.high : zone.low;
  const targetValue = rounded >= zone.low && rounded <= zone.high ? rounded : edge;
  return { condition: zone.role === 'demand' ? 'below' : 'above', targetValue };
}

/**
 * The reader's rule for this zone, an enabled one first. A zone's edges move a
 * little as bars arrive, so any rule in the same direction inside it counts.
 */
export function findZoneAlert<T extends PriceRule>(alerts: readonly T[], zone: ZoneEdges): T | null {
  const rule = zoneAlertRule(zone);
  if (!rule) return null;
  const matching = alerts.filter((alert) => (
    alert.condition === rule.condition && alert.targetValue >= zone.low - 0.005 && alert.targetValue <= zone.high + 0.005
  ));
  return matching.find((alert) => alert.enabled) ?? matching[0] ?? null;
}
