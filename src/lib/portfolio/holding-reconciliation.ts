import { fixed, fixedDivide, fixedMultiply, fixedToNumber } from '../money/fixed';

/*
 * "แก้ให้ตรงกับโบรก" — bring one holding in line with what the broker shows.
 *
 * Like the portfolio total, a holding is not a stored number: it is replayed
 * from the ledger. So matching the broker means writing the ONE ordinary ledger
 * row that closes the gap, using only types the ledger already has:
 *
 * - More shares at the broker → an `initial_position` ("นำเข้าสถานะตั้งต้น") for
 *   the missing shares. It adds shares and cost without spending cash and
 *   without inventing a profit, which is what a forgotten or pre-app purchase
 *   is. Its price is chosen so the new average cost lands on the broker's.
 * - Fewer shares → a `disposal` of the extra shares at the price they were sold
 *   for (the current price unless the owner says otherwise). Selling never moves
 *   the average cost of what is left, under weighted-average accounting.
 *
 * What it cannot do honestly is change the average cost while the quantity
 * stays the same: that is a mistake in an earlier buy, and it is fixed there.
 */

export type HoldingReconciliationPlan =
  | {
    ok: true;
    type: 'initial_position';
    quantity: string;
    price: string;
    /** Where the average lands; differs from the wanted one only when it cannot be reached. */
    resultingAverageCost: number;
    averageMatches: boolean;
  }
  | {
    ok: true;
    type: 'disposal';
    quantity: string;
    price: string;
    resultingAverageCost: number;
    averageMatches: boolean;
  }
  | {
    ok: false;
    code: 'invalid' | 'no-change' | 'average-only' | 'price-needed';
    message: string;
  };

const DECIMALS = 8;
const EPSILON = 0.005;

function decimalString(value: number, places = DECIMALS) {
  return Number(value.toFixed(places)).toString();
}

export function planHoldingReconciliation({
  currentQuantity,
  currentAverageCost,
  targetQuantity,
  targetAverageCost,
  salePrice,
}: {
  currentQuantity: number;
  currentAverageCost: number;
  targetQuantity: number;
  /** Null when the owner left it blank: keep the average as it is. */
  targetAverageCost: number | null;
  /** The price extra shares were sold at; the current market price by default. */
  salePrice: number | null;
}): HoldingReconciliationPlan {
  if (!Number.isFinite(targetQuantity) || targetQuantity < 0) {
    return { ok: false, code: 'invalid', message: 'จำนวนหุ้นต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
  }
  if (targetAverageCost !== null && (!Number.isFinite(targetAverageCost) || targetAverageCost <= 0)) {
    return { ok: false, code: 'invalid', message: 'ต้นทุนเฉลี่ยต้องมากกว่า 0' };
  }
  const wantedAverage = targetAverageCost ?? currentAverageCost;
  const delta = Number((targetQuantity - currentQuantity).toFixed(DECIMALS));

  if (delta === 0) {
    if (targetAverageCost !== null && Math.abs(targetAverageCost - currentAverageCost) > EPSILON) {
      return {
        ok: false,
        code: 'average-only',
        message: 'จำนวนหุ้นตรงกันแล้ว ต้นทุนเฉลี่ยที่ไม่ตรงมาจากรายการซื้อเดิม ให้แก้ราคาในรายการนั้นที่ Transaction Ledger',
      };
    }
    return { ok: false, code: 'no-change', message: 'ตรงกับโบรกแล้ว ไม่ต้องปรับ' };
  }

  if (delta > 0) {
    // (q·c + Δ·p) / Q = C  →  p = (Q·C − q·c) / Δ
    const needed = fixedToNumber(fixedDivide(
      fixedMultiply(fixed(targetQuantity), fixed(wantedAverage)) - fixedMultiply(fixed(currentQuantity), fixed(currentAverageCost)),
      fixed(delta),
    ));
    // A target average below what the shares already held cost cannot be reached
    // by adding shares; fall back to adding them at the wanted average.
    const reachable = needed > 0;
    const price = reachable ? needed : wantedAverage;
    const resultingAverage = (currentQuantity * currentAverageCost + delta * price) / targetQuantity;
    return {
      ok: true,
      type: 'initial_position',
      quantity: decimalString(delta),
      price: decimalString(price, 4),
      resultingAverageCost: resultingAverage,
      averageMatches: Math.abs(resultingAverage - wantedAverage) <= EPSILON,
    };
  }

  if (salePrice === null || !Number.isFinite(salePrice) || salePrice <= 0) {
    return { ok: false, code: 'price-needed', message: 'กรอกราคาที่ขายหุ้นส่วนที่หายไป' };
  }
  return {
    ok: true,
    type: 'disposal',
    quantity: decimalString(-delta),
    price: decimalString(salePrice, 4),
    resultingAverageCost: currentAverageCost,
    averageMatches: targetAverageCost === null || Math.abs(targetAverageCost - currentAverageCost) <= EPSILON,
  };
}
