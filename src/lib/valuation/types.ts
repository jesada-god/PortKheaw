import type { Category, MethodId } from './config';
import type { ValuationWait } from './queue';
import type { ProfileId } from './recipes';

export type QualityId = 'roe' | 'roic' | 'margin' | 'growth' | 'debt';
/** The business beside others of its kind. Facts only: never part of a value. */
export interface Quality {
  kind: ProfileId;
  companies: number;
  /** `place`: in the top, middle or bottom third of the others. `debt` is net debt over a year's profit before depreciation. */
  items: Array<{ id: QualityId; value: number; middle: number; place: 'high' | 'middle' | 'low' }>;
  /** The middle share's price over its value, less one, across the kind. */
  gap?: number;
}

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

/** Why a figure is only a rough one. */
export type RoughReason =
  /** The recipe alone strayed from the price or fell short, so every method had a say. */
  | 'all-methods'
  /** Said beside `all-methods`: fewer than two of the recipe's own methods could be used. */
  | 'few-main'
  /** Several times above or below the price: more likely our error than the market's. */
  | 'far'
  /** The highest method is more than twice the lowest. */
  | 'wide'
  | 'one-method'
  /** The accounts lack what the usual methods need, so sales or book value stood in. */
  | 'stand-in'
  | 'old-statements'
  /** A foreign company, read from its last twelve months rather than from its filings. */
  | 'foreign';

/** Whole-company figures from the market, for a company whose filings do not state them. In US dollars. */
export interface MarketFigures {
  /** Every class of share, counted in the listed one. */
  shares: number | null;
  /** Last twelve months. */
  eps: number | null;
  revenue: number | null;
  periodEnd: string | null;
}

export interface MethodResult { id: MethodId; value: number; weight: number; baseWeight: number }

/** The numbers behind one "เพราะอะไร" sentence; the words are in presentation.ts. */
export type Reason =
  | { id: 'dcf'; growth: number; value: number }
  | { id: 'own-pe' | 'own-paffo'; multiple: number; now: number | null }
  | { id: 'sector-pe' | 'sector-paffo'; multiple: number; count: number; now: number | null; broad?: boolean }
  | { id: 'sector-ev-sales'; multiple: number; count: number; broad?: boolean }
  | { id: 'own-ps' | 'own-pb'; multiple: number; now: number }
  | { id: 'own-ev-ebitda'; multiple: number; now: number | null }
  /** `broad`: no industry group was large enough, so this is the whole market. */
  | { id: 'sector-ps' | 'sector-pb' | 'sector-ev-ebitda'; multiple: number; count: number; broad?: boolean }
  | { id: 'residual-income'; roe: number; required: number; book: number }
  | { id: 'reverse-dcf'; implied: number; past: number; years: number };

export interface Assumptions {
  /** `null` when there were no yearly accounts to tell it from. */
  category: Category | null;
  /** The kind of business whose recipe was used. Absent: sorted by industry code alone. */
  profile?: ProfileId;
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
  /** Normal profit before interest, tax, depreciation and amortisation, over revenue. */
  ebitdaMargin?: number;
  roe?: number;
  payout?: number;
  bookPerShare?: number;
}

/** How the figure was reached decides how far such figures have missed by. */
export type BandKind = 'firm' | 'wide' | 'pooled';

export interface StatementRef { periodEnd: string; filedAt: string | null; form: string | null }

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
    /**
     * Around `value`, as wide as figures like it have missed the price a year later by.
     * Absent when the figure is too far from the price, or its kind was never tested.
     */
    band?: { low: number; high: number };
    /** Analysts' mean EPS for the next fiscal year. Context only: never part of `value`. */
    nextYearEps?: number;
    quality?: Quality;
    /**
     * What the market pays today for a business with such figures, per share, and how far above
     * it the share usually trades (0.2 is 20%). Context only: never part of `value`.
     */
    goingRate?: { value: number; usual: number };
    /** Quarter ends after the history file was written, on today's share count. */
    recent?: ValuationHistory['points'];
    /** New shares per old one since the history file was written. Absent when none were split. */
    splitSinceHistory?: number;
    price: number;
    statement: StatementRef;
    methods: MethodResult[];
    assumptions: Assumptions;
    tunedWeights: boolean;
    reasons: Reason[];
    /** Absent or empty: the usual methods agree. */
    rough?: RoughReason[];
  }
  | ResultBase & { status: 'unavailable'; reason: UnavailableReason; category: Category | null; methods: MethodResult[] };

/** Past quarter ends as today's formulas would have valued them. */
export interface ValuationHistory {
  points: Array<{ date: string; price: number; low?: number; high?: number }>;
  /** How often the price a year later was below, inside and above the band, over the whole test. */
  below: number;
  inside: number;
  above: number;
}

/** What the stock page receives. */
export type ValuationView =
  | { result: ValuationResult; computedAt: string | null; history?: ValuationHistory | null; wait?: ValuationWait }
  | { result: null; reason: UnavailableReason; wait?: ValuationWait };
