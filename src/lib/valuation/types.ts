import type { Category, MethodId } from './config';

/** Money is in US dollars per share or US dollars; rates are fractions. */

export type UnavailableReason =
  /** Not in the system yet: queued for the next run. */
  | 'pending'
  | 'fund'
  | 'foreign-currency'
  | 'foreign-filer'
  | 'no-statements'
  | 'old-statements'
  | 'no-price'
  | 'losses'
  | 'not-enough-data'
  | 'methods-disagree';

export interface MethodResult { id: MethodId; value: number; weight: number; baseWeight: number }

/** The numbers behind one "เพราะอะไร" sentence; the words are in presentation.ts. */
export type Reason =
  | { id: 'dcf'; growth: number; value: number }
  | { id: 'own-pe' | 'own-paffo'; multiple: number; now: number | null }
  | { id: 'sector-pe' | 'sector-paffo'; multiple: number; count: number; now: number | null }
  | { id: 'sector-ev-sales'; multiple: number; count: number }
  | { id: 'residual-income'; roe: number; required: number; book: number }
  | { id: 'reverse-dcf'; implied: number; past: number; years: number };

export interface Assumptions {
  category: Category;
  riskFree: number;
  beta: number | null;
  costOfEquity: number | null;
  terminalGrowth: number;
  growthStart: number | null;
  growth3: number | null;
  growth5: number | null;
  netMargin: number | null;
  normalEps: number | null;
  shares: number | null;
  cash: number | null;
  debt: number | null;
  revenue: number | null;
  wacc?: number;
  roic?: number | null;
  fullGrowthYears?: number;
  cashMargin?: number;
  matureMargin?: number | null;
  impliedGrowth?: number;
  affoPerShare?: number;
  roe?: number;
  payout?: number;
  bookPerShare?: number;
}

export interface StatementRef { periodEnd: string; filedAt: string; form: string }

interface ResultBase {
  modelVersion: string;
  /** The trading day whose close was used. */
  date: string;
  price: number | null;
  statement: StatementRef | null;
}

export type ValuationResult =
  | ResultBase & {
    status: 'available';
    value: number;
    price: number;
    statement: StatementRef;
    methods: MethodResult[];
    assumptions: Assumptions;
    tunedWeights: boolean;
    reasons: Reason[];
  }
  | ResultBase & { status: 'unavailable'; reason: UnavailableReason; category: Category | null; methods: MethodResult[] };

/** What the stock page receives. */
export type ValuationView =
  | { result: ValuationResult; computedAt: string | null }
  | { result: null; reason: UnavailableReason };
