import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import type { CompanyFinancials, LineItemId, StatementPeriod } from './types';

/** Words and comparisons for the งบการเงิน tab. Rules only: nothing is predicted. */

export const NO_DATA = 'ไม่มีข้อมูล';

const CURRENCY_NAMES: Record<string, string> = {
  USD: 'ดอลลาร์สหรัฐ', EUR: 'ยูโร', TWD: 'ดอลลาร์ไต้หวัน', CNY: 'หยวน', JPY: 'เยน', GBP: 'ปอนด์',
  CAD: 'ดอลลาร์แคนาดา', CHF: 'ฟรังก์สวิส', HKD: 'ดอลลาร์ฮ่องกง', KRW: 'วอน', INR: 'รูปี',
  DKK: 'โครนเดนมาร์ก', SEK: 'โครนาสวีเดน', BRL: 'เรียลบราซิล', AUD: 'ดอลลาร์ออสเตรเลีย', THB: 'บาท',
};

export const currencyName = (currency: string) =>
  CURRENCY_NAMES[currency] ? `${CURRENCY_NAMES[currency]} (${currency})` : currency;

const present = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value);

const withCurrency = (magnitude: string, negative: boolean, currency: string | null) => {
  const signed = `${negative ? '-' : ''}${magnitude}`;
  // Number then code, the way the page header writes its price.
  return currency === null ? signed : `${signed} ${currency}`;
};

/** The size and its Thai unit apart, for a figure that sets them in two sizes. */
export function amountParts(value: number, digits = 2): { number: string; unit: string } {
  const size = Math.abs(value);
  const [divisor, unit] = size >= 999.995e9 ? [1e12, 'ล้านล้าน']
    : size >= 999.995e6 ? [1e9, 'พันล้าน']
      : size >= 1e6 ? [1e6, 'ล้าน'] : [1, ''];
  return {
    number: (size / divisor).toLocaleString('en-US', {
      minimumFractionDigits: divisor === 1 ? 0 : digits, maximumFractionDigits: divisor === 1 ? 0 : digits,
    }),
    unit,
  };
}

function scaled(value: number, digits: number): string {
  const { number, unit } = amountParts(value, digits);
  return unit ? `${number} ${unit}` : number;
}

/** `115.84 พันล้าน USD`. Pass `null` where the unit is already in the heading. */
export function formatAmount(value: number | null | undefined, currency: string | null, digits = 2): string {
  return present(value) ? withCurrency(scaled(value, digits), value < 0, currency) : NO_DATA;
}

export function formatPerShare(value: number | null | undefined, currency: string | null): string {
  if (!present(value)) return NO_DATA;
  return withCurrency(Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), value < 0, currency);
}

export function periodName(period: StatementPeriod): string {
  return period.fiscalQuarter === null
    ? `ปีงบ ${period.fiscalYear}`
    : `ไตรมาส ${period.fiscalQuarter} ปีงบ ${period.fiscalYear}`;
}

export const shortPeriodName = (period: StatementPeriod) =>
  period.fiscalQuarter === null ? `FY${period.fiscalYear}` : `Q${period.fiscalQuarter} FY${String(period.fiscalYear).slice(-2)}`;

export const periodEndText = (period: { periodEnd: string }) => `สิ้นงวด ${formatThaiDateOnly(period.periodEnd)}`;

/** The same quarter (or the year) one fiscal year earlier. */
export function yearEarlier(period: StatementPeriod, periods: readonly StatementPeriod[]): StatementPeriod | null {
  return periods.find((item) => item.fiscalQuarter === period.fiscalQuarter && item.fiscalYear === period.fiscalYear - 1) ?? null;
}

export function netMargin(period: StatementPeriod | null): number | null {
  const { revenue, netIncome } = period?.values ?? {};
  return present(revenue) && present(netIncome) && revenue > 0 ? netIncome / revenue * 100 : null;
}

export type Direction = 'up' | 'down' | 'flat';
export interface Comparison { direction: Direction; text: string }

/** Smaller moves than this print as "ใกล้เคียงเดิม" in the summary sentence. */
const FLAT_PERCENT = 0.5;
const FLAT_POINTS = 0.1;

const directionOf = (change: number, flat: number): Direction =>
  Math.abs(change) < flat ? 'flat' : change > 0 ? 'up' : 'down';

/**
 * Change against a year earlier. A percentage of a loss has no meaning, so a
 * loss on either side is put into words instead.
 */
export function compareAmount(now: number | null | undefined, before: number | null | undefined): Comparison | null {
  if (!present(now) || !present(before)) return null;
  if (before <= 0) {
    if (now > 0) return before < 0 ? { direction: 'up', text: 'พลิกจากขาดทุนเป็นกำไร' } : null;
    if (now === before) return { direction: 'flat', text: 'ขาดทุนเท่าเดิม' };
    return now > before ? { direction: 'up', text: 'ขาดทุนลดลง' } : { direction: 'down', text: 'ขาดทุนเพิ่มขึ้น' };
  }
  if (now < 0) return { direction: 'down', text: 'พลิกจากกำไรเป็นขาดทุน' };
  const percent = (now / before - 1) * 100;
  const rounded = Number(percent.toFixed(1));
  return {
    direction: directionOf(rounded, 0.05),
    text: `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`,
  };
}

export function comparePoints(now: number | null, before: number | null): Comparison | null {
  if (now === null || before === null) return null;
  const rounded = Number((now - before).toFixed(1));
  return { direction: directionOf(rounded, 0.05), text: `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} จุด` };
}

/**
 * The opening sentence, e.g. "รายได้และกำไรเพิ่มขึ้นจากปีก่อน แต่อัตรากำไรลดลง".
 * Built from the same three comparisons printed under it.
 */
export function summarizePeriod(period: StatementPeriod, before: StatementPeriod | null): string {
  const name = periodName(period);
  const { revenue, netIncome } = period.values;
  const loss = present(netIncome) && netIncome < 0;
  if (!before) return `${name}: ${loss ? 'บริษัทขาดทุน' : 'มีงบแล้ว'} แต่ไม่มีงวดเดียวกันของปีก่อนให้เทียบ`;

  const word = { up: 'เพิ่มขึ้น', down: 'ลดลง', flat: 'ใกล้เคียงเดิม' } as const;
  const priorRevenue = before.values.revenue;
  const priorIncome = before.values.netIncome;
  const revenueMove = present(revenue) && present(priorRevenue) && priorRevenue > 0
    ? directionOf((revenue / priorRevenue - 1) * 100, FLAT_PERCENT) : null;
  const incomeMove = present(netIncome) && present(priorIncome) && netIncome > 0 && priorIncome > 0
    ? directionOf((netIncome / priorIncome - 1) * 100, FLAT_PERCENT) : null;
  const incomeWords = incomeMove === null ? compareAmount(netIncome, priorIncome)?.text ?? null : null;

  // Profit moved in or out of a loss: the margin adds nothing to that.
  if (incomeWords) {
    if (revenueMove === null) return `${name}: ${incomeWords}เมื่อเทียบกับปีก่อน`;
    const better = !loss || incomeWords === 'ขาดทุนลดลง';
    const join = (revenueMove === 'up') === better || revenueMove === 'flat' ? 'และ' : 'แต่';
    return `${name}: รายได้${revenueMove === 'flat' ? 'ใกล้เคียงปีก่อน' : `${word[revenueMove]}จากปีก่อน`} ${join}${incomeWords}`;
  }
  if (revenueMove === null && incomeMove === null) return `${name}: ข้อมูลไม่พอสำหรับเทียบกับปีก่อน`;
  // "ใกล้เคียงปีก่อน" already carries the comparison; the others need it added.
  const versus = (move: Direction) => move === 'flat' ? 'ใกล้เคียงปีก่อน' : `${word[move]}จากปีก่อน`;
  if (revenueMove === null) return `${name}: กำไรสุทธิ${versus(incomeMove!)}`;
  if (incomeMove === null) return `${name}: รายได้${versus(revenueMove)}`;

  const margins = [netMargin(period), netMargin(before)];
  const marginMove = margins[0] === null || margins[1] === null ? null : directionOf(margins[0] - margins[1], FLAT_POINTS);
  if (revenueMove === incomeMove) {
    if (marginMove === null) return `${name}: รายได้และกำไร${versus(revenueMove)}`;
    if (marginMove === revenueMove) return `${name}: รายได้ กำไร และอัตรากำไร${versus(revenueMove)}`;
    const join = marginMove === 'flat' ? 'โดย' : 'แต่';
    return `${name}: รายได้และกำไร${versus(revenueMove)} ${join}อัตรากำไร${word[marginMove]}`;
  }
  const lead = `รายได้${versus(revenueMove)} แต่กำไร${word[incomeMove]}`;
  if (marginMove === null) return `${name}: ${lead}`;
  return `${name}: ${lead} ${marginMove === incomeMove ? 'ทำให้' : 'และ'}อัตรากำไร${word[marginMove]}`;
}

export type PriceToEarnings =
  | { kind: 'ratio'; value: number; method: string }
  | { kind: 'loss'; method: string }
  | { kind: 'unavailable'; reason: string };

const EPS_METHOD = {
  'full-year': 'EPS ปรับลดทั้งปีงบล่าสุดที่บริษัทรายงาน',
  'four-quarters': 'EPS ปรับลดรวม 4 ไตรมาสล่าสุด',
  'income-over-shares': 'กำไรสุทธิ 12 เดือนล่าสุด หารจำนวนหุ้นปรับลดเฉลี่ย เพราะไม่มี EPS ของไตรมาส 4 แยก',
} as const;

export function priceToEarnings(
  data: CompanyFinancials,
  price: number | null,
  priceCurrency: string | null,
): PriceToEarnings {
  const { ttm } = data;
  // A loss is a loss in any currency, and per any share.
  if (ttm && present(ttm.netIncome) && ttm.netIncome < 0 && (ttm.dilutedEps === null || ttm.dilutedEps <= 0)) {
    return { kind: 'loss', method: 'ขาดทุนสุทธิใน 12 เดือนล่าสุด จึงคำนวณ P/E ไม่ได้' };
  }
  if (data.foreignFiler) {
    return { kind: 'unavailable', reason: 'หุ้นต่างชาติ: หุ้นที่ซื้อขายในสหรัฐอาจไม่เท่ากับหุ้นในงบ 1 ต่อ 1 จึงไม่คำนวณ' };
  }
  if (data.currency !== priceCurrency) return { kind: 'unavailable', reason: 'ราคาหุ้นกับงบใช้คนละสกุลเงิน' };
  if (!data.splitsVerified) return { kind: 'unavailable', reason: 'ตรวจการแตกหุ้นล่าสุดไม่สำเร็จ ลองใหม่ภายหลัง' };
  if (!ttm || !present(ttm.dilutedEps) || ttm.epsMethod === null) return { kind: 'unavailable', reason: 'ข้อมูล EPS 12 เดือนไม่ครบ' };
  if (ttm.dilutedEps <= 0) return { kind: 'loss', method: 'EPS 12 เดือนล่าสุดติดลบ จึงคำนวณ P/E ไม่ได้' };
  if (!present(price) || price <= 0) return { kind: 'unavailable', reason: 'ไม่มีราคาล่าสุด' };
  return { kind: 'ratio', value: price / ttm.dilutedEps, method: `ราคาล่าสุด ÷ ${EPS_METHOD[ttm.epsMethod]}` };
}

export interface CompanyValue { value: number; currency: string; method: string }

/** The page's own market value, else price × the latest diluted share count. */
export function companyValue(
  data: CompanyFinancials,
  marketCapitalization: number | null,
  price: number | null,
  priceCurrency: string | null,
): CompanyValue | null {
  if (!priceCurrency) return null;
  if (present(marketCapitalization) && marketCapitalization > 0) {
    return { value: marketCapitalization, currency: priceCurrency, method: 'ราคาหุ้น × จำนวนหุ้นทั้งหมด' };
  }
  const shares = [...data.quarters].reverse().find((item) => present(item.values.dilutedShares))?.values.dilutedShares
    ?? data.annual.at(-1)?.values.dilutedShares;
  if (data.foreignFiler || !data.splitsVerified || !present(price) || !present(shares)) return null;
  return { value: price * shares, currency: priceCurrency, method: 'ราคาล่าสุด × จำนวนหุ้นปรับลดในงบล่าสุด' };
}

export function priceToSales(data: CompanyFinancials, value: CompanyValue | null): number | null {
  const revenue = data.ttm?.revenue;
  if (!value || value.currency !== data.currency || !present(revenue) || revenue <= 0) return null;
  return value.value / revenue;
}

export interface StatementRow { id: LineItemId; label: string; strong?: boolean; format?: 'per-share' | 'shares' }
export interface Statement { id: 'income' | 'balance' | 'cash'; title: string; rows: StatementRow[] }

export const STATEMENTS: Statement[] = [
  {
    id: 'income', title: 'งบกำไรขาดทุน',
    rows: [
      { id: 'revenue', label: 'รายได้', strong: true },
      { id: 'costOfRevenue', label: 'ต้นทุนขาย' },
      { id: 'grossProfit', label: 'กำไรขั้นต้น', strong: true },
      { id: 'researchAndDevelopment', label: 'ค่าวิจัยและพัฒนา' },
      { id: 'sellingGeneralAdmin', label: 'ค่าขายและบริหาร' },
      { id: 'operatingIncome', label: 'กำไรจากการดำเนินงาน', strong: true },
      { id: 'incomeBeforeTax', label: 'กำไรก่อนภาษี' },
      { id: 'incomeTax', label: 'ภาษีเงินได้' },
      { id: 'netIncome', label: 'กำไรสุทธิ', strong: true },
      { id: 'dilutedEps', label: 'EPS ปรับลด', format: 'per-share' },
      { id: 'dilutedShares', label: 'จำนวนหุ้นปรับลดเฉลี่ย', format: 'shares' },
    ],
  },
  {
    id: 'balance', title: 'งบดุล',
    rows: [
      { id: 'cash', label: 'เงินสดและรายการเทียบเท่า' },
      { id: 'shortTermInvestments', label: 'เงินลงทุนระยะสั้น' },
      { id: 'receivables', label: 'ลูกหนี้การค้า' },
      { id: 'inventory', label: 'สินค้าคงเหลือ' },
      { id: 'currentAssets', label: 'สินทรัพย์หมุนเวียน' },
      { id: 'totalAssets', label: 'สินทรัพย์รวม', strong: true },
      { id: 'currentLiabilities', label: 'หนี้สินหมุนเวียน' },
      { id: 'debt', label: 'หนี้เงินกู้และหุ้นกู้' },
      { id: 'totalLiabilities', label: 'หนี้สินรวม', strong: true },
      { id: 'equity', label: 'ส่วนของผู้ถือหุ้น', strong: true },
    ],
  },
  {
    id: 'cash', title: 'งบกระแสเงินสด',
    rows: [
      { id: 'operatingCashFlow', label: 'เงินสดจากการดำเนินงาน', strong: true },
      { id: 'capitalExpenditure', label: 'เงินลงทุนในทรัพย์สิน' },
      { id: 'freeCashFlow', label: 'กระแสเงินสดอิสระ', strong: true },
      { id: 'investingCashFlow', label: 'เงินสดจากการลงทุน' },
      { id: 'financingCashFlow', label: 'เงินสดจากการจัดหาเงิน' },
      { id: 'dividendsPaid', label: 'เงินปันผลจ่าย' },
      { id: 'shareBuybacks', label: 'เงินซื้อหุ้นคืน' },
    ],
  },
];

/** Table cells are in millions, the unit the filings themselves use. */
export function formatStatementValue(row: StatementRow, value: number | undefined): string {
  if (!present(value)) return NO_DATA;
  if (row.format === 'per-share') return formatPerShare(value, null);
  const millions = value / 1e6;
  return millions.toLocaleString('en-US', { maximumFractionDigits: Math.abs(millions) < 100 ? 1 : 0 });
}

/** Nothing newer is readable, though by the calendar something should exist. */
export function statementsLookOld(data: CompanyFinancials, now: string): boolean {
  const age = (Date.parse(now) - Date.parse(data.latestFiling.periodEnd)) / 86_400_000;
  // A year plus four months to file it; a quarter plus its two-month deadline.
  return age > (data.foreignFiler ? 490 : 215);
}
