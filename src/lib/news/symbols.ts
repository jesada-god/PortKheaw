/**
 * One spelling per ticker, shared by what the job stores and what a page asks
 * for. The app writes `BTC-USD` and accepts `BRK-B`; the news feed writes
 * `BTCUSD` and `BRK.B`.
 */
export function canonicalNewsSymbol(raw: string): string {
  const symbol = raw.trim().toUpperCase();
  const pair = /^([A-Z0-9]+)[-/](USD[TC]?)$/.exec(symbol);
  if (pair) return `${pair[1]}${pair[2]}`;
  return symbol.replace(/^([A-Z]+)-([A-Z])$/, '$1.$2');
}

/** Indices (`^GSPC`) and futures (`CL=F`) have no company news to ask for. */
export function isNewsQuerySymbol(canonical: string): boolean {
  return /^[A-Z][A-Z0-9]{0,11}(\.[A-Z]{1,3})?$/.test(canonical);
}
