/**
 * How far a price moved, in the three words Home colours by.
 *
 * Below `FLAT_MOVE_PERCENT` either way the move is drawn gray: a green
 * "+0.03%" states a direction the day did not really have. At or past
 * `STRONG_MOVE_PERCENT` a row is marked as a strong mover so it stands out in
 * a list without a separate "biggest movers" block.
 */
export const FLAT_MOVE_PERCENT = 0.1;
export const STRONG_MOVE_PERCENT = 3;

export type Move = 'up' | 'down' | 'flat' | 'unknown';

export function moveOf(percent: number | null | undefined): Move {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return 'unknown';
  if (Math.abs(percent) < FLAT_MOVE_PERCENT) return 'flat';
  return percent > 0 ? 'up' : 'down';
}

export function isStrongMove(percent: number | null | undefined): boolean {
  return typeof percent === 'number' && Number.isFinite(percent) && Math.abs(percent) >= STRONG_MOVE_PERCENT;
}
