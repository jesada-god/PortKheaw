/**
 * Company accounts as filed, in the shape the งบการเงิน tab draws.
 *
 * Every figure is a reported number or arithmetic on reported numbers. `null`
 * always means "not reported" and never stands for zero.
 */

export type LineItemId =
  // Income statement
  | 'revenue' | 'costOfRevenue' | 'grossProfit' | 'researchAndDevelopment' | 'sellingGeneralAdmin'
  | 'operatingIncome' | 'incomeBeforeTax' | 'incomeTax' | 'netIncome' | 'dilutedEps' | 'dilutedShares'
  // Balance sheet
  | 'cash' | 'shortTermInvestments' | 'receivables' | 'inventory' | 'currentAssets' | 'totalAssets'
  | 'currentLiabilities' | 'totalLiabilities' | 'debt' | 'equity'
  // Cash flow
  | 'operatingCashFlow' | 'capitalExpenditure' | 'freeCashFlow' | 'dividendsPaid' | 'shareBuybacks'
  | 'investingCashFlow' | 'financingCashFlow';

export type PeriodValues = Partial<Record<LineItemId, number>>;

export interface StatementPeriod {
  /** Last day of the period, `YYYY-MM-DD`. */
  periodEnd: string;
  /** The COMPANY'S fiscal year, which need not match the calendar year. */
  fiscalYear: number;
  /** 1–4 for a quarter, `null` for a full year. */
  fiscalQuarter: 1 | 2 | 3 | 4 | null;
  values: PeriodValues;
  /** Items worked out as a year-to-date difference rather than reported alone. */
  derived: LineItemId[];
}

export interface TrailingTwelveMonths {
  periodEnd: string;
  revenue: number | null;
  netIncome: number | null;
  freeCashFlow: number | null;
  dilutedEps: number | null;
  /** How `dilutedEps` was reached; `null` when it could not be. */
  epsMethod: 'full-year' | 'four-quarters' | 'income-over-shares' | null;
}

export interface LatestFiling {
  form: string;
  /** Period end the filing covers. */
  periodEnd: string;
  filedAt: string;
  url: string | null;
}

export interface CompanyFinancials {
  symbol: string;
  companyName: string | null;
  /** The currency the company reports in. Never converted. */
  currency: string;
  /** Oldest first. */
  quarters: StatementPeriod[];
  annual: StatementPeriod[];
  ttm: TrailingTwelveMonths | null;
  latestFiling: LatestFiling;
  /** Splits applied to older per-share figures, newest first. */
  splits: StockSplit[];
  /** False when the price history could not be asked for a very recent split. */
  splitsVerified: boolean;
  /** True for a 20-F/40-F filer: one ADR may not equal one ordinary share. */
  foreignFiler: boolean;
}

export interface StockSplit {
  /** First day the new share count applies, `YYYY-MM-DD`. */
  date: string;
  /** New shares per old share: 10 for a 10-for-1, 0.1 for a 1-for-10. */
  ratio: number;
}

export type FinancialsUnavailableReason =
  /** The regulator has no company under this ticker. */
  | 'not-listed'
  /** The company exists but its filings carry no usable statements. */
  | 'no-statements';

export type FinancialsResult =
  | { status: 'available'; data: CompanyFinancials }
  | { status: 'unavailable'; reason: FinancialsUnavailableReason };
