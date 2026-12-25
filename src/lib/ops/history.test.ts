import { describe, expect, it } from 'vitest';
import { firstSlot, passRate, slotLevel, slotStart, slotText, weekOf, type OpsWeekRow } from './history';

const row = (slot: number, passed: number, failed = 0, empty = 0): OpsWeekRow => ({ slot, service: 'price', passed, failed, empty, msTotal: 0, msCount: 0 });

describe('the last seven days', () => {
  it('calls a quarter without calls nothing, and one lone failure not a broken quarter', () => {
    expect([undefined, row(1, 0, 0, 0), row(1, 5), row(1, 0, 0, 4), row(1, 0, 1), row(1, 90, 3), row(1, 3, 3)].map(slotLevel))
      .toEqual(['none', 'none', 'ok', 'ok', 'some', 'some', 'most']);
  });
  it('puts every quarter in its place, oldest first', () => {
    const slots = weekOf({ slot: 100, rows: [row(100, 1), row(73, 2), row(72, 3)] }, 'price');
    expect(slots).toHaveLength(28);
    expect([slots[0]?.passed, slots[27]?.passed, slots.filter(Boolean).length]).toEqual([2, 1, 2]);
  });
  it('never rounds a failure away', () => {
    expect(passRate([row(1, 99_999, 1)])).toBe('99.9%');
    expect(passRate([row(1, 4)])).toBe('100%');
    expect(passRate([undefined, row(1, 0, 0, 2)])).toBeNull();
  });
  it('opens on the latest trouble', () => {
    expect(firstSlot({ slot: 9, rows: [row(5, 1, 1), row(8, 1)] })).toBe(5);
    expect(firstSlot({ slot: 9, rows: [] })).toBe(9);
  });
  it('names a quarter by the clock in Bangkok', () => {
    const slot = Math.floor((Date.parse('2026-12-24T18:00:00Z') + 25_200_000) / 21_600_000);
    expect(new Date(slotStart(slot)).toISOString()).toBe('2026-12-24T17:00:00.000Z');
    expect(slotText(slot)).toContain('25');
    expect(slotText(slot)).toContain('00:00–06:00');
  });
});
