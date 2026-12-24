/** Stories the Home market list carries: five shown, five more on request. */
export const MARKET_WIDE_NEWS_LIMIT = 10;
export const MARKET_WIDE_RELEVANCE_THRESHOLD = 4;

/** Index funds and volatility products: a story tagged with one is about the market. */
const MARKET_SYMBOLS = new Set(['SPY', 'QQQ', 'DIA', 'IWM', 'VOO', 'VTI', 'VIX', 'VIXY', 'UVXY']);
/**
 * How much of the body is read. The subject of a news story is in its opening;
 * further down, any company story mentions "stocks" and "the Fed" in passing.
 */
const LEAD_CHARS = 600;

const MACRO_PATTERNS = [
  /\b(?:federal reserve|fed|fomc|interest rates?|rate (?:cut|hike|decision))\b/i,
  /\b(?:inflation|cpi|pce|payrolls?|nonfarm|jobs report|unemployment|gdp|recession)\b/i,
  /\b(?:treasury|bond yields?|10-year yield|yield curve|us dollar|dollar index|dxy)\b/i,
  /\b(?:crude oil|oil prices?|commodit(?:y|ies)|gold prices?)\b/i,
  /\b(?:geopolitic|war|conflict|sanctions?|tariffs?|trade war)\b/i,
  /\b(?:systemic risk|financial stability|bank crisis|credit crisis|default|government shutdown)\b/i,
  /\b(?:regulation|regulator|antitrust|securities and exchange commission|\bsec\b)\b/i,
];

const MARKET_PATTERNS = [
  /\b(?:stock market|financial markets?|global markets?|equities|wall street)\b/i,
  /\b(?:s&p ?500|nasdaq|dow jones|russell 2000|index futures?|major indices)\b/i,
  /\b(?:stocks|shares)\b.*\b(?:rally|selloff|slump|surge|fall|rise|drop)\b/i,
  /\bfutures\b/i,
];

/**
 * The market itself moving is a catalyst too: "Futures slip as Micron crashes"
 * names no macro figure, but it is the broad market's direction for the day.
 */
const MARKET_MOVE_PATTERNS = [
  /\b(?:futures|stocks|equities|indices|wall street|markets?)\b[^.]{0,40}?\b(?:rall(?:y|ies)|sell-?off|slump|surge|tumble|plunge|rebound|slip|slide|sink|fall|drop|rise|climb|jump|extend)/i,
];

/** One company's paperwork with its exchange. "Nasdaq" here is a landlord, not an index. */
const ROUTINE_NOTICE = /\b(?:minimum bid|bid price|listing (?:rule|requirement|standard)s?|non-?compliance|delist(?:ed|ing)?|nasdaq (?:notice|notification|deficiency))\b/i;
export const isRoutineNotice = (title: string) => ROUTINE_NOTICE.test(title);

const LOW_SIGNAL_PATTERNS = [
  /\b(?:stocks? to buy|stocks? to sell|buy rating|sell rating|price target|trading signal)\b/i,
  /\b(?:contract win|partnership agreement|quarterly earnings|earnings beat|earnings miss)\b/i,
];

export interface MarketNewsText {
  title: string;
  content: string;
  symbols: readonly string[];
}

const anyMatch = (patterns: readonly RegExp[], text: string) => patterns.some((pattern) => pattern.test(text));
const countMatches = (patterns: readonly RegExp[], text: string) => patterns.filter((pattern) => pattern.test(text)).length;
const openingOf = (article: MarketNewsText) => `${article.title} ${article.content.slice(0, LEAD_CHARS)}`;
const isTaggedToMarket = (article: MarketNewsText) => article.symbols.some((symbol) => MARKET_SYMBOLS.has(symbol));

export function marketNewsRelevanceScore(article: MarketNewsText): number {
  const text = openingOf(article);
  const macroHits = countMatches(MACRO_PATTERNS, text) + countMatches(MARKET_MOVE_PATTERNS, text);
  const marketHits = countMatches(MARKET_PATTERNS, text) + (isTaggedToMarket(article) ? 1 : 0);
  const penalty = anyMatch(LOW_SIGNAL_PATTERNS, text) ? 5 : 0;
  return Math.min(6, macroHits * 3) + Math.min(4, marketHits * 2) - penalty;
}

/**
 * A market story must establish both a market-wide subject and a material
 * macro/systemic catalyst. Single-stock recommendations and routine company
 * updates stay out even when their copy happens to contain "stocks".
 *
 * A story tagged to one or two companies has to say so in its HEADLINE: the
 * opening of an ordinary company story often sets the scene with the index.
 */
export function isMarketWideNews(article: MarketNewsText): boolean {
  const text = openingOf(article);
  const tagged = isTaggedToMarket(article);
  if (isRoutineNotice(article.title)) return false;
  if (!tagged && !anyMatch(MARKET_PATTERNS, text)) return false;
  if (anyMatch(LOW_SIGNAL_PATTERNS, text)) return false;
  const companyStory = !tagged && article.symbols.length > 0 && article.symbols.length <= 2;
  if (companyStory && !anyMatch([...MACRO_PATTERNS, ...MARKET_PATTERNS, ...MARKET_MOVE_PATTERNS], article.title)) return false;
  return marketNewsRelevanceScore(article) >= MARKET_WIDE_RELEVANCE_THRESHOLD;
}
