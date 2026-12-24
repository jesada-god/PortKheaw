/**
 * One name per exchange, the one the instrument master uses. Profile sources
 * spell them their own way: Yahoo splits Nasdaq by listing tier and runs
 * "NYSEArca" together, others write them out in full.
 */
const NAMES: Readonly<Record<string, string>> = {
  NASDAQGS: 'NASDAQ',
  NASDAQGM: 'NASDAQ',
  NASDAQCM: 'NASDAQ',
  'NASDAQ GLOBAL SELECT': 'NASDAQ',
  'NASDAQ GLOBAL MARKET': 'NASDAQ',
  'NASDAQ CAPITAL MARKET': 'NASDAQ',
  'NEW YORK STOCK EXCHANGE': 'NYSE',
  NYSEARCA: 'NYSE Arca',
  'NYSE ARCA': 'NYSE Arca',
  'NEW YORK STOCK EXCHANGE ARCA': 'NYSE Arca',
  NYSEAMERICAN: 'NYSE American',
  'NYSE AMERICAN': 'NYSE American',
  'CBOE US': 'Cboe',
};

/** An exchange not listed here keeps the name it came with. */
export function exchangeDisplayName(value: string | null | undefined): string | null {
  const name = value?.trim();
  return name ? NAMES[name.toUpperCase()] ?? name : null;
}
