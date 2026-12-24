import type { OptionContract, OptionsChain } from '@/src/lib/market-data/options/contracts';
import { BANGKOK_TIME_ZONE, formatThaiDateOnly, THAI_LOCALE } from '@/src/lib/presentation/datetime';
import { optionIntrinsicValue, optionMarketQuote } from '@/src/lib/market-data/quote-model';

/**
 * Pure presentation model for the Options Chain panel.
 *
 * Nothing here invents a value: every field either comes from the provider's
 * contract or is derived by an existing, already-tested calculation
 * (`optionMarketQuote`, `optionIntrinsicValue`). A field the provider did not
 * supply renders as {@link UNAVAILABLE} — never as 0, never as a guess.
 *
 * The virtual-window helper lives here too because the chain rows are
 * variable-height: a fixed row height was what made the old table overlap its
 * own content. Heights are measured by the component and fed back in, so the
 * math stays pure and testable.
 */

/** The single glyph the whole panel uses for "the provider did not supply this". */
export const UNAVAILABLE = '–';

export interface StrikeRow {
  strike: number;
  call: OptionContract | null;
  put: OptionContract | null;
}

export type Moneyness = 'ITM' | 'ATM' | 'OTM';

/** Half-width of the ATM band, as a fraction of spot. Unchanged from the original panel. */
export const ATM_BAND = 0.0025;

export function formatNumber(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? UNAVAILABLE
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

export function formatMoney(value: number | null | undefined, digits = 2): string {
  const formatted = formatNumber(value, digits);
  return formatted === UNAVAILABLE ? UNAVAILABLE : `$${formatted}`;
}

export function formatPercent(fraction: number | null | undefined, digits = 2): string {
  const formatted = formatNumber(fraction === null || fraction === undefined ? null : fraction * 100, digits);
  return formatted === UNAVAILABLE ? UNAVAILABLE : `${formatted}%`;
}

/** ATM inside the band, otherwise the provider's own ITM flag when it supplied one. */
export function moneyness(contract: OptionContract, spot: number): Moneyness {
  if (!Number.isFinite(spot) || spot <= 0) return 'OTM';
  if (Math.abs(contract.strike - spot) / spot <= ATM_BAND) return 'ATM';
  const inTheMoney = contract.type === 'call' ? spot > contract.strike : spot < contract.strike;
  return inTheMoney ? 'ITM' : 'OTM';
}

export function isAtmStrike(strike: number, spot: number): boolean {
  return Number.isFinite(spot) && spot > 0 && Math.abs(strike - spot) / spot <= ATM_BAND;
}

export function isOutsideExpectedMove(
  strike: number,
  expectedMove: { lower: number | null; upper: number | null } | null | undefined,
): boolean {
  const lower = expectedMove?.lower;
  const upper = expectedMove?.upper;
  if (lower === null || lower === undefined || upper === null || upper === undefined) return false;
  return strike < lower || strike > upper;
}

/** Groups the chain into one row per strike, keeping only strikes inside ±`rangePercent` of spot. */
export function buildStrikeRows(chain: OptionsChain, rangePercent: number): StrikeRow[] {
  const lower = chain.spot * (1 - rangePercent / 100);
  const upper = chain.spot * (1 + rangePercent / 100);
  const byStrike = new Map<number, StrikeRow>();
  for (const contract of [...chain.calls, ...chain.puts]) {
    if (contract.strike < lower || contract.strike > upper) continue;
    const row = byStrike.get(contract.strike) ?? { strike: contract.strike, call: null, put: null };
    row[contract.type] = contract;
    byStrike.set(contract.strike, row);
  }
  return [...byStrike.values()].sort((left, right) => left.strike - right.strike);
}

export interface OptionMetric {
  key: string;
  label: string;
  value: string;
  /** Native tooltip, so a beginner can decode the abbreviation without extra chrome. */
  title: string;
}

/** Bid / Ask / Mid / Last — the price block. */
export function priceMetrics(contract: OptionContract): OptionMetric[] {
  const quote = optionMarketQuote(contract);
  return [
    { key: 'bid', label: 'Bid', value: formatNumber(quote.bid), title: 'Bid · ราคาเสนอซื้อที่ดีที่สุด' },
    { key: 'ask', label: 'Ask', value: formatNumber(quote.ask), title: 'Ask · ราคาเสนอขายที่ดีที่สุด' },
    { key: 'mid', label: 'Mid', value: formatNumber(quote.midpoint), title: 'Midpoint · กึ่งกลางระหว่าง Bid และ Ask' },
    { key: 'last', label: 'Last', value: formatNumber(quote.last), title: 'Last · ราคาซื้อขายล่าสุด' },
  ];
}

/** Vol / OI / IV / Int — the activity block. */
export function activityMetrics(contract: OptionContract, spot: number): OptionMetric[] {
  const quote = optionMarketQuote(contract);
  const intrinsic = Number.isFinite(spot) && spot > 0 ? optionIntrinsicValue(contract, spot) : null;
  return [
    { key: 'volume', label: 'Vol', value: formatNumber(quote.volume, 0), title: 'Volume · จำนวนสัญญาที่ซื้อขายวันนี้' },
    { key: 'openInterest', label: 'OI', value: formatNumber(quote.openInterest, 0), title: 'Open Interest · สัญญาคงค้าง' },
    { key: 'impliedVolatility', label: 'IV', value: formatPercent(quote.impliedVolatility), title: 'Implied Volatility · ความผันผวนแฝง' },
    { key: 'intrinsic', label: 'Int', value: formatNumber(intrinsic), title: 'Intrinsic value · มูลค่าที่แท้จริงเมื่อใช้สิทธิ' },
  ];
}

/** Δ / Γ / Θ — always rendered, so a missing Greek reads as "–" instead of vanishing. */
export function greekMetrics(contract: OptionContract): OptionMetric[] {
  return [
    { key: 'delta', label: 'Δ', value: formatNumber(contract.delta, 4), title: 'Delta · ราคาออปชันเปลี่ยนเท่าไรเมื่อหุ้นขยับ $1' },
    { key: 'gamma', label: 'Γ', value: formatNumber(contract.gamma, 4), title: 'Gamma · Delta เปลี่ยนเร็วแค่ไหน' },
    { key: 'theta', label: 'Θ', value: formatNumber(contract.theta, 4), title: 'Theta · มูลค่าที่หายไปต่อวันจากเวลา' },
  ];
}

export function hasAnyGreek(contract: OptionContract): boolean {
  return [contract.delta, contract.gamma, contract.theta, contract.vega, contract.rho]
    .some((value) => value !== null && Number.isFinite(value));
}

/**
 * A contract symbol can be 20+ characters (OCC format). It is never shortened by
 * dropping characters — the full string stays in `title` and the DOM, and CSS
 * truncates it — so copy/paste and assistive tech still see the real identifier.
 */
export function contractSymbolLabel(contract: OptionContract): string {
  return contract.contractSymbol;
}

/* ------------------------------------------------------------------ */
/* Display-only figures for the options page. None feeds a signal.     */
/* ------------------------------------------------------------------ */

export interface ContractFigures {
  /** Mid × the contract multiplier: what one contract costs. */
  cost: number | null;
  /** Strike + Mid for a call, Strike − Mid for a put. */
  breakEven: number | null;
  /** (Ask − Bid) ÷ Mid × 100. */
  spreadPercent: number | null;
}

/** A spread wider than this share of Mid is called wide. */
export const WIDE_SPREAD_PERCENT = 10;

export function contractFigures(contract: OptionContract): ContractFigures {
  const { bid, ask, midpoint } = optionMarketQuote(contract);
  if (midpoint === null || !(midpoint > 0)) return { cost: null, breakEven: null, spreadPercent: null };
  return {
    cost: midpoint * contract.multiplier,
    breakEven: contract.type === 'call' ? contract.strike + midpoint : contract.strike - midpoint,
    spreadPercent: bid === null || ask === null ? null : ((ask - bid) / midpoint) * 100,
  };
}

/** (Strike ÷ stock price − 1) × 100. */
export function strikeDistancePercent(strike: number, spot: number): number | null {
  return Number.isFinite(spot) && spot > 0 ? (strike / spot - 1) * 100 : null;
}

/** The `count` strikes nearest the stock price, in price order. */
export function nearestStrikeRows(chain: OptionsChain, count: number): StrikeRow[] {
  return buildStrikeRows(chain, 100)
    .sort((left, right) => Math.abs(left.strike - chain.spot) - Math.abs(right.strike - chain.spot) || left.strike - right.strike)
    .slice(0, count)
    .sort((left, right) => left.strike - right.strike);
}

/** Whole calendar days from one `YYYY-MM-DD` to another. */
export function daysBetween(from: string, to: string): number | null {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(days) ? Math.round(days) : null;
}

/**
 * The expiry the page opens on. One that ends today has no time left, so its
 * expected range is zero wide; it stays selectable but is never the default.
 */
export function defaultExpiration(expirations: readonly string[], today: string): string {
  const sorted = [...expirations].sort();
  return sorted.find((value) => (daysBetween(today, value) ?? 0) >= 1) ?? sorted.at(-1) ?? '';
}

/** `15 ม.ค.`, with the พ.ศ. year once the date is not in the coming months. */
export function expirationLabel(value: string, today: string): string {
  const date = new Date(`${value}T12:00:00.000Z`);
  if (Number.isNaN(date.valueOf())) return UNAVAILABLE;
  const far = Math.abs(daysBetween(today, value) ?? 0) > 330;
  return new Intl.DateTimeFormat(THAI_LOCALE, {
    day: 'numeric', month: 'short', ...(far ? { year: 'numeric' } : {}), timeZone: BANGKOK_TIME_ZONE,
  }).format(date);
}

/** `419K`, `1.2M`: the whole number stays one tap away. */
export function compactCount(value: number | null): string {
  return value === null || !Number.isFinite(value) ? UNAVAILABLE
    : new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 }).format(value);
}

/** Two decimals, or none on a whole number: `$612.50`, `$140`. */
export function formatDollars(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE;
  const digits = Number.isInteger(Math.round(value * 100) / 100) ? 0 : 2;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/* ------------------------------------------------------------------ */
/* Variable-height virtual window                                      */
/* ------------------------------------------------------------------ */

export interface VirtualWindow {
  /** First rendered row index (inclusive). */
  start: number;
  /** Last rendered row index (exclusive). */
  end: number;
  /** Spacer above the rendered rows, in px. */
  padTop: number;
  /** Spacer below the rendered rows, in px. */
  padBottom: number;
  /** Full scrollable height, in px. */
  totalHeight: number;
}

export interface VirtualWindowInput {
  count: number;
  scrollTop: number;
  viewportHeight: number;
  /** Rows rendered beyond each edge of the viewport. */
  overscan: number;
  /** Height used for rows that have not been measured yet. */
  estimate: number;
  /** Measured heights by row index. Missing entries fall back to `estimate`. */
  heights: ReadonlyMap<number, number>;
}

/**
 * Windows a variable-height list. Rows keep their natural height — the window is
 * computed from measured heights instead of forcing every row into one constant,
 * which is exactly the defect that made cells overlap.
 */
export function computeVirtualWindow({
  count,
  scrollTop,
  viewportHeight,
  overscan,
  estimate,
  heights,
}: VirtualWindowInput): VirtualWindow {
  if (count <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0, totalHeight: 0 };

  const safeEstimate = Number.isFinite(estimate) && estimate > 0 ? estimate : 1;
  const offsets: number[] = new Array(count + 1);
  offsets[0] = 0;
  for (let index = 0; index < count; index += 1) {
    const measured = heights.get(index);
    const height = measured !== undefined && Number.isFinite(measured) && measured > 0 ? measured : safeEstimate;
    offsets[index + 1] = offsets[index] + height;
  }
  const totalHeight = offsets[count];

  const top = Math.max(0, Math.min(scrollTop, totalHeight));
  const bottom = Math.min(totalHeight, top + Math.max(0, viewportHeight));

  let first = 0;
  while (first < count - 1 && offsets[first + 1] <= top) first += 1;
  let last = first;
  while (last < count && offsets[last] < bottom) last += 1;

  const start = Math.max(0, first - overscan);
  const end = Math.min(count, Math.max(last + overscan, start + 1));
  return {
    start,
    end,
    padTop: offsets[start],
    padBottom: totalHeight - offsets[end],
    totalHeight,
  };
}

/** The chain's own notices, by how the service words them, in the reader's language. */
const CHAIN_NOTICE: readonly (readonly [RegExp, string | ((match: RegExpMatchArray) => string)])[] = [
  [/^Serving stale/, 'โหลดข้อมูลใหม่ไม่สำเร็จ จึงแสดงข้อมูลเก่าที่เก็บไว้'],
  [/^Serving server-cached/, 'เป็นข้อมูลที่เก็บไว้ก่อนหน้านี้'],
  [/^Underlying spot is not realtime/, 'ราคาหุ้นไม่ใช่เรียลไทม์ และอาจคนละเวลากับข้อมูลออปชัน'],
  [/^Underlying spot came from the confirmed daily close/, 'โหลดราคาหุ้นล่าสุดไม่ได้ จึงใช้ราคาปิดรายวันแทน'],
  [/^Open interest is end-of-day and settled on (\d{4}-\d{2}-\d{2})/, (match) => `จำนวนสัญญาคงค้าง (OI) เป็นค่าสิ้นวันของ ${formatThaiDateOnly(match[1])}`],
  [/^Open interest is unavailable/, 'ไม่มีจำนวนสัญญาคงค้าง (OI) จึงให้น้ำหนักกับข้อมูลส่วนที่เหลือแทน'],
  [/contract catalogue carries open interest only/, 'จำนวนสัญญาคงค้าง (OI) กับราคาซื้อขายมาจากข้อมูลคนละชุดกัน'],
  [/^Options market data covered (\d+) of (\d+)/, (match) => `มีราคาซื้อขาย ${match[1]} จาก ${match[2]} สัญญา ที่เหลือแสดงเป็น “${UNAVAILABLE}”`],
  [/^(No options market data matched|Options market data (could not be loaded|is not entitled|was unavailable)|Options market-data response)/, 'ไม่มีราคาซื้อขาย Volume, IV และ Greeks ของสัญญาชุดนี้'],
  [/^Options market data was truncated/, 'โหลดราคาซื้อขายมาได้ไม่ครบทุกสัญญา'],
  [/^Implied volatility and Greeks for (\d+) contracts/, (match) => `IV และ Greeks ของ ${match[1]} สัญญา PortKheaw คำนวณเองจากราคาของสัญญานั้น`],
  [/^Implied volatility could not be derived/, 'คำนวณ IV ไม่ได้ เพราะมีคู่ Call/Put ที่มีราคาครบไม่พอ'],
  [/^ATM IV sample contains only one option side/, 'ATM IV คิดจากสัญญาฝั่งเดียว'],
  [/^Contracts contain more than one as-of/, 'ข้อมูลสัญญามาจากหลายช่วงเวลา'],
  [/^Provider omits deliverable multiplier/, 'ไม่มีตัวคูณสัญญามาให้ จึงใช้ค่ามาตรฐาน 100 หุ้นต่อสัญญา'],
  [/^Invalid crossed bid\/ask/, 'ตัดราคาที่ Bid สูงกว่า Ask ออก'],
  [/^(Excluded|Provider response contained contracts outside|Duplicate)/, 'ตัดสัญญาที่ข้อมูลผิดหรือซ้ำออก'],
];

/** An unknown notice stays as it came: untranslated is better than lost. */
export function chainNotice(notice: string): string {
  for (const [pattern, copy] of CHAIN_NOTICE) {
    const match = notice.match(pattern);
    if (match) return typeof copy === 'string' ? copy : copy(match);
  }
  return notice;
}
