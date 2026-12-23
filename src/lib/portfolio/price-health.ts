import type { PortfolioSummary } from './types';

/*
 * Are the prices behind the portfolio's figures fresh enough to trust?
 *
 * Each holding already says it quietly ("ข้อมูลล่าสุดที่บันทึกไว้" in its
 * card), but a reader looks at the headline total, not at every card. When the
 * price provider has been failing, the total is quietly built from old prices,
 * so the portfolio says it once, at the top, and names which ones.
 */
export interface PriceHealth {
  /** Held symbols with no usable price at all — the total reads "—". */
  missing: string[];
  /** Held symbols priced from a saved, out-of-date quote. */
  stale: string[];
  /** The oldest of those saved quotes, for "ราคาล่าสุดเมื่อ …". */
  oldestAsOf: string | null;
}

export function portfolioPriceHealth(summary: PortfolioSummary): PriceHealth {
  const missing = new Set<string>();
  const stale = new Set<string>();
  let oldestAsOf: string | null = null;
  const consider = (asOf: string | null | undefined) => {
    if (asOf && (oldestAsOf === null || asOf < oldestAsOf)) oldestAsOf = asOf;
  };
  for (const holding of summary.holdings) {
    if (holding.quantity <= 0) continue;
    if (holding.marketPrice === null) missing.add(holding.symbol);
    else if (holding.priceStale) {
      stale.add(holding.symbol);
      consider(holding.priceAsOf);
    }
  }
  for (const position of summary.optionPositions) {
    if (position.status !== 'open') continue;
    const name = position.underlyingSymbol;
    if (position.marketValue === null) missing.add(name);
    else if (position.quoteFreshness === 'stale') {
      stale.add(name);
      consider(position.quoteAsOf);
    }
  }
  return { missing: [...missing].sort(), stale: [...stale].filter((symbol) => !missing.has(symbol)).sort(), oldestAsOf };
}

/** "AAPL, NVDA และอีก 3 ตัว" — names, but never a wall of them. */
export function listSymbols(symbols: readonly string[], shown = 3): string {
  if (symbols.length <= shown) return symbols.join(', ');
  return `${symbols.slice(0, shown).join(', ')} และอีก ${symbols.length - shown} ตัว`;
}
