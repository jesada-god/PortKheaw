import { fixed, fixedToNumber } from '../money/fixed';

/*
 * Reconciling a portfolio to a value the owner already knows.
 *
 * A portfolio's total value is not a stored number — it is `cash + market
 * value of positions`, recomputed from the Transaction Ledger on every read.
 * So "set my portfolio to $12,000" cannot be an update; the only honest way to
 * land on a different total without inventing holdings is to move external
 * cash in or out, which is exactly what a deposit or a withdrawal is.
 *
 * That is what this plans: it turns a wanted total into one ordinary ledger
 * cash flow. Positions, quantities and cost basis are untouched, and because
 * deposits and withdrawals are external capital rather than trading results,
 * profit and loss does not move either.
 *
 * The same function runs in the browser (to preview) and on the server (to
 * decide). The server recomputes the current value from the ledger first and
 * never reads a total the client sent.
 */

export const RECONCILIATION_EPSILON = 0.01;
export const MAXIMUM_RECONCILED_VALUE = 1_000_000_000_000;

export type PortfolioReconciliationFailureCode =
  | 'value-unavailable'
  | 'invalid'
  | 'no-change'
  | 'insufficient-cash';

/**
 * How the owner said what they want: a new total ("ตั้งยอดใหม่"), or simply an
 * amount to put in ("ฝากเงิน") or take out ("ถอนเงิน").
 */
export type PortfolioCashMode = 'target' | 'deposit' | 'withdrawal';

export interface PortfolioReconciliationPlan {
  ok: true;
  /** The ledger transaction type this reconciliation will write. */
  type: 'deposit' | 'withdrawal';
  /**
   * Null only for a plain deposit or withdrawal on a portfolio whose total
   * cannot be priced right now: moving cash does not need the total.
   */
  currentTotalUsd: number | null;
  targetTotalUsd: number | null;
  /** Signed: positive adds cash, negative removes it. */
  deltaUsd: number;
  /** Unsigned amount written to the ledger row. */
  amountUsd: number;
  cashBeforeUsd: number;
  cashAfterUsd: number;
}

export interface PortfolioReconciliationRefusal {
  ok: false;
  code: PortfolioReconciliationFailureCode;
  message: string;
  /** Present on `insufficient-cash`: how much cash may still be withdrawn. */
  maxWithdrawableUsd?: number;
  /** Present on `insufficient-cash`: the lowest total this portfolio can reach. */
  minimumTotalUsd?: number;
}

export type PortfolioReconciliationResult =
  | PortfolioReconciliationPlan
  | PortfolioReconciliationRefusal;

function round(value: number): number {
  return fixedToNumber(fixed(value.toFixed(2)));
}

export function planPortfolioReconciliation({
  currentTotalUsd,
  cashBalanceUsd,
  targetTotalUsd,
}: {
  currentTotalUsd: number | null;
  cashBalanceUsd: number;
  targetTotalUsd: number;
}): PortfolioReconciliationResult {
  if (currentTotalUsd === null || !Number.isFinite(currentTotalUsd)) {
    return {
      ok: false,
      code: 'value-unavailable',
      message: 'ยังปรับยอดไม่ได้ เพราะบางสินทรัพย์ยังไม่มีราคาจริง จึงคำนวณมูลค่าปัจจุบันไม่ได้',
    };
  }
  if (!Number.isFinite(targetTotalUsd) || targetTotalUsd < 0 || targetTotalUsd > MAXIMUM_RECONCILED_VALUE) {
    return { ok: false, code: 'invalid', message: 'มูลค่าพอร์ตรวมที่ต้องการต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
  }

  const current = round(currentTotalUsd);
  const target = round(targetTotalUsd);
  const cashBefore = round(cashBalanceUsd);
  const delta = round(target - current);

  if (Math.abs(delta) < RECONCILIATION_EPSILON) {
    return { ok: false, code: 'no-change', message: 'ยอดที่กรอกเท่ากับมูลค่าปัจจุบัน จึงไม่ต้องปรับยอด' };
  }

  /*
   * Lowering the total means taking cash out, and a reconciliation may not be
   * the thing that pushes a portfolio into negative cash. If the owner wants a
   * lower total than the cash on hand allows, the gap is in a transaction or a
   * position, and that is where it has to be fixed.
   */
  const maxWithdrawable = Math.max(0, cashBefore);
  if (delta < 0 && Math.abs(delta) > maxWithdrawable + RECONCILIATION_EPSILON / 2) {
    return {
      ok: false,
      code: 'insufficient-cash',
      message: 'เงินสดในพอร์ตไม่พอสำหรับการลดยอดเท่านี้',
      maxWithdrawableUsd: maxWithdrawable,
      minimumTotalUsd: round(current - maxWithdrawable),
    };
  }

  return {
    ok: true,
    type: delta > 0 ? 'deposit' : 'withdrawal',
    currentTotalUsd: current,
    targetTotalUsd: target,
    deltaUsd: delta,
    amountUsd: round(Math.abs(delta)),
    cashBeforeUsd: cashBefore,
    cashAfterUsd: round(cashBefore + delta),
  };
}

export const RECONCILIATION_NOTE_PRESETS = [
  'ปรับยอดเริ่มต้น',
  'นำเข้าพอร์ตเดิม',
  'กระทบยอด',
] as const;

/**
 * A plain deposit or withdrawal of a typed amount — the everyday way to change
 * how much money is in a portfolio, without working out a new total first.
 *
 * Unlike a target total, it does not need every position priced: it moves cash
 * and nothing else, so a missing quote only blanks the "total after" preview.
 * A withdrawal is still held to the cash on hand, for the same reason as above.
 */
export function planPortfolioCashMove({
  mode,
  amountUsd,
  currentTotalUsd,
  cashBalanceUsd,
}: {
  mode: Exclude<PortfolioCashMode, 'target'>;
  amountUsd: number;
  currentTotalUsd: number | null;
  cashBalanceUsd: number;
}): PortfolioReconciliationResult {
  if (!Number.isFinite(amountUsd) || amountUsd < 0 || amountUsd > MAXIMUM_RECONCILED_VALUE) {
    return { ok: false, code: 'invalid', message: 'จำนวนเงินต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
  }
  const amount = round(amountUsd);
  if (amount < RECONCILIATION_EPSILON) {
    return { ok: false, code: 'no-change', message: 'กรอกจำนวนเงินที่ต้องการก่อน' };
  }
  const cashBefore = round(cashBalanceUsd);
  const maxWithdrawable = Math.max(0, cashBefore);
  if (mode === 'withdrawal' && amount > maxWithdrawable + RECONCILIATION_EPSILON / 2) {
    const current = currentTotalUsd === null || !Number.isFinite(currentTotalUsd) ? null : round(currentTotalUsd);
    return {
      ok: false,
      code: 'insufficient-cash',
      message: 'เงินสดในพอร์ตไม่พอสำหรับการถอนเท่านี้',
      maxWithdrawableUsd: maxWithdrawable,
      ...(current === null ? {} : { minimumTotalUsd: round(current - maxWithdrawable) }),
    };
  }
  const delta = mode === 'deposit' ? amount : -amount;
  const current = currentTotalUsd === null || !Number.isFinite(currentTotalUsd) ? null : round(currentTotalUsd);
  return {
    ok: true,
    type: mode,
    currentTotalUsd: current,
    targetTotalUsd: current === null ? null : round(current + delta),
    deltaUsd: delta,
    amountUsd: amount,
    cashBeforeUsd: cashBefore,
    cashAfterUsd: round(cashBefore + delta),
  };
}

/** One entry point for the sheet and the server, whichever way the owner asked. */
export function planPortfolioCashChange({
  mode,
  value,
  currentTotalUsd,
  cashBalanceUsd,
}: {
  mode: PortfolioCashMode;
  /** The new total for `target`; the amount to move otherwise. USD. */
  value: number;
  currentTotalUsd: number | null;
  cashBalanceUsd: number;
}): PortfolioReconciliationResult {
  return mode === 'target'
    ? planPortfolioReconciliation({ currentTotalUsd, cashBalanceUsd, targetTotalUsd: value })
    : planPortfolioCashMove({ mode, amountUsd: value, currentTotalUsd, cashBalanceUsd });
}
