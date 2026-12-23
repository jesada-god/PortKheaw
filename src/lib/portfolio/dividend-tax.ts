import type { PortfolioTransaction } from './types';

/*
 * ภาษีปันผลหัก ณ ที่จ่าย — the tax a US company's dividend loses before it lands.
 *
 * The ledger has no column for it, and it does not need one: the tax is money
 * that left the portfolio, which is what a `fee` already is. A dividend with tax
 * is therefore written as TWO rows — the gross `dividend` and a `fee` for the
 * tax — and this marker in the fee's note is how the yearly summary tells the
 * tax apart from a broker's charge. Cash and every return figure come out the
 * same either way; only the label differs.
 */
export const WITHHOLDING_TAX_NOTE = 'ภาษีปันผลหัก ณ ที่จ่าย';

export function isWithholdingTax(transaction: Pick<PortfolioTransaction, 'type' | 'note'>): boolean {
  return transaction.type === 'fee' && (transaction.note ?? '').startsWith(WITHHOLDING_TAX_NOTE);
}

/** The note written on the tax row: the marker, then which dividend it came off. */
export function withholdingTaxNote(symbol: string | null | undefined): string {
  const name = (symbol ?? '').trim().toUpperCase();
  return name ? `${WITHHOLDING_TAX_NOTE} (${name})` : WITHHOLDING_TAX_NOTE;
}

/**
 * The idempotency key of a dividend's tax row, derived from the dividend's own.
 *
 * Derived rather than random so a retried save cannot write the tax twice: the
 * same dividend always asks for the same tax key, and the ledger refuses a key
 * it has already seen. Only the UUID's version digit changes, so the result is
 * still a valid UUID and never equal to the key it came from.
 */
export function dividendTaxKey(dividendKey: string): string {
  const version = dividendKey.charAt(14);
  return `${dividendKey.slice(0, 14)}${version === '5' ? '8' : '5'}${dividendKey.slice(15)}`;
}
