import { describe, expect, it } from 'vitest';
import { FLAT_MOVE_PERCENT, isStrongMove, moveOf, STRONG_MOVE_PERCENT } from './move';

describe('moveOf', () => {
  it('reads a move too small to call as flat, not as a direction', () => {
    expect(moveOf(0)).toBe('flat');
    expect(moveOf(FLAT_MOVE_PERCENT / 2)).toBe('flat');
    expect(moveOf(-FLAT_MOVE_PERCENT / 2)).toBe('flat');
    expect(moveOf(FLAT_MOVE_PERCENT)).toBe('up');
    expect(moveOf(-1)).toBe('down');
    expect(moveOf(null)).toBe('unknown');
    expect(moveOf(Number.NaN)).toBe('unknown');
  });

  it('marks strong movers either way', () => {
    expect(isStrongMove(STRONG_MOVE_PERCENT)).toBe(true);
    expect(isStrongMove(-8.3)).toBe(true);
    expect(isStrongMove(2.9)).toBe(false);
    expect(isStrongMove(null)).toBe(false);
  });
});
