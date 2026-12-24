import { describe, expect, it } from 'vitest';
import { findZoneAlert, zoneAlertRule } from './zone-alert';

const demand = { role: 'demand' as const, low: 118.253, high: 126.9789 };
const supply = { role: 'supply' as const, low: 144.851, high: 150.59 };

describe('zone alerts', () => {
  it('waits at the edge facing the price, rounded into the zone', () => {
    expect(zoneAlertRule(demand)).toEqual({ condition: 'below', targetValue: 126.97 });
    expect(zoneAlertRule(supply)).toEqual({ condition: 'above', targetValue: 144.86 });
    expect(zoneAlertRule({ ...supply, low: 144.85 })?.targetValue).toBe(144.85);
  });

  it('keeps the exact edge when a zone is thinner than a cent', () => {
    expect(zoneAlertRule({ role: 'demand', low: 0.1234, high: 0.1239 })?.targetValue).toBe(0.1239);
  });

  it('has nothing to wait for once price is inside', () => {
    expect(zoneAlertRule({ ...demand, role: 'active' })).toBeNull();
    expect(findZoneAlert([{ condition: 'below', targetValue: 120, enabled: true }], { ...demand, role: 'active' })).toBeNull();
  });

  it('recognises a rule inside the zone in the same direction, enabled first', () => {
    const rules = [
      { id: 'other-side', condition: 'above' as const, targetValue: 120, enabled: true },
      { id: 'outside', condition: 'below' as const, targetValue: 110, enabled: true },
      { id: 'off', condition: 'below' as const, targetValue: 126.97, enabled: false },
      { id: 'on', condition: 'below' as const, targetValue: 126.5, enabled: true },
    ];
    expect(findZoneAlert(rules, demand)?.id).toBe('on');
    expect(findZoneAlert(rules.slice(0, 3), demand)?.id).toBe('off');
    expect(findZoneAlert(rules.slice(0, 2), demand)).toBeNull();
  });
});
