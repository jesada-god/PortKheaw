/**
 * What the reader paid, placed on a chart of split-adjusted prices.
 *
 * SPLITS. The chart has already divided every old price by every split. The
 * ledger has only done so for splits the reader recorded. For one that was not,
 * the lot is either still in old shares, or was typed in afterwards already
 * adjusted; the stock's own close on the purchase day tells which. When it
 * cannot tell, there is no line: a cost ten times too high is worse than none.
 *
 * DIVIDENDS. The chart also lowers old prices by later dividends. The cost is
 * NOT lowered: the money paid is the money paid, and profit is measured against
 * today's real price. So an old candle can sit below the cost line on a day the
 * reader did pay that price, and the card says so.
 */

export interface CostLot {
  occurredAt: string;
  remainingQuantity: number;
  /** USD per share. */
  unitCost: number;
}

/** `ratio` new shares for each old one: 10 for a 10-for-1. */
export interface SplitEvent { at: string; ratio: number }

export interface PositionCost {
  quantity: number;
  averageCost: number;
  /** True when a split missing from the ledger was applied here. */
  splitApplied: boolean;
}

/** Ledger and exchange can date one split a few days apart. */
const SAME_SPLIT_DAYS = 10;
/** How far a trade may sit from the day's close and still be recognised, as a ratio. */
const CLOSE_MATCH = 1.35;

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;

function closeOn(closes: readonly { date: string; close: number }[], date: string): number | null {
  let found: number | null = null;
  for (const item of closes) {
    if (item.date > date) break;
    if (day(date) - day(item.date) <= 7) found = item.close;
  }
  return found;
}

/**
 * `null` when nothing is held, or when a split makes the true cost unknowable.
 * `closes` are split-adjusted (not dividend-adjusted) daily closes, oldest first.
 */
export function positionCost(input: {
  lots: readonly CostLot[];
  splits: readonly SplitEvent[];
  recordedSplits: readonly SplitEvent[];
  closes: readonly { date: string; close: number }[];
}): PositionCost | null {
  const unrecorded = input.splits.filter((split) => split.ratio > 0 && split.ratio !== 1 && !input.recordedSplits.some((own) => (
    Math.abs(day(own.at) - day(split.at)) <= SAME_SPLIT_DAYS && Math.abs(own.ratio / split.ratio - 1) < 0.01
  )));
  let quantity = 0;
  let cost = 0;
  let splitApplied = false;
  for (const lot of input.lots) {
    if (!(lot.remainingQuantity > 0)) continue;
    const factor = unrecorded.reduce((product, split) => (day(split.at) > day(lot.occurredAt) ? product * split.ratio : product), 1);
    let shares = lot.remainingQuantity;
    if (factor !== 1) {
      const close = closeOn(input.closes, lot.occurredAt.slice(0, 10));
      if (close == null || !(lot.unitCost > 0)) return null;
      const matches = (price: number) => Math.max(price / close, close / price) <= CLOSE_MATCH;
      const [oldShares, alreadyAdjusted] = [matches(lot.unitCost / factor), matches(lot.unitCost)];
      if (oldShares === alreadyAdjusted) return null;
      if (oldShares) { shares *= factor; splitApplied = true; }
    }
    quantity += shares;
    cost += lot.remainingQuantity * lot.unitCost;
  }
  return quantity > 0 ? { quantity, averageCost: cost / quantity, splitApplied } : null;
}

export interface CostResult { amount: number; percent: number | null }

/** Profit or loss at `price`, before fees and without dividends received. */
export function resultAt(price: number, position: Pick<PositionCost, 'quantity' | 'averageCost'>): CostResult {
  const perShare = price - position.averageCost;
  return {
    amount: perShare * position.quantity,
    percent: position.averageCost > 0 ? (perShare / position.averageCost) * 100 : null,
  };
}
