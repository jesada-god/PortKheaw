/** The reader's own order of a list, and what one move does to it. */

interface Orderable { symbol: string; createdAt: string }

/**
 * Rows as the reader arranged them. A stock the order has never heard of was just
 * added, so it comes first, newest on top.
 */
export function arrangeRows<T extends Orderable>(rows: readonly T[], order: readonly string[]): T[] {
  const places = new Map(order.map((symbol, place) => [symbol, place]));
  return [...rows].sort((left, right) => {
    const a = places.get(left.symbol) ?? -1;
    const b = places.get(right.symbol) ?? -1;
    return a - b || right.createdAt.localeCompare(left.createdAt) || left.symbol.localeCompare(right.symbol);
  });
}

/**
 * The whole list after `symbol` was dropped into `shown`, which may be only part of
 * it: a filter hides rows, and those keep their places. The stock goes right after
 * the row it was dropped under, or right before the one it was dropped above.
 */
export function moveWithin(all: readonly string[], shown: readonly string[], symbol: string): string[] {
  const rest = all.filter((item) => item !== symbol);
  const at = shown.indexOf(symbol);
  const above = shown[at - 1];
  const below = shown[at + 1];
  const index = above !== undefined && rest.includes(above) ? rest.indexOf(above) + 1
    : below !== undefined && rest.includes(below) ? rest.indexOf(below)
      : 0;
  return [...rest.slice(0, index), symbol, ...rest.slice(index)];
}
