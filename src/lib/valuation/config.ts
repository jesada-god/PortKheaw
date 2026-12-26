/**
 * Every constant of the fair-value model, in one place.
 *
 * Rates, margins and growth are fractions: 0.05 is 5%. Changing anything here
 * changes published values, so `MODEL_VERSION` moves with it and the backtest is
 * run again (`npm run valuation:backtest`).
 */
export const MODEL_VERSION = 'pk-value-4';

export type Category = 'fast-growth' | 'steady' | 'cyclical' | 'financial' | 'reit' | 'unprofitable-growth';
export type MethodId = 'dcf' | 'own-pe' | 'sector-pe' | 'residual-income' | 'own-paffo' | 'sector-paffo' | 'sector-ev-sales'
  /** Rougher stand-ins, used only when the methods above give fewer than two answers. */
  | 'own-ps' | 'sector-ps' | 'own-pb' | 'sector-pb'
  /** Enterprise value to profit before interest, tax, depreciation and amortisation. */
  | 'own-ev-ebitda' | 'sector-ev-ebitda';

export const VALUATION_CONFIG = {
  dcf: {
    years: 10,
    equityRiskPremium: 0.05,
    terminalGrowthCap: 0.03,
    /** WACC stays at least this far above terminal growth. */
    minWaccSpread: 0.04,
    growthMin: -0.05,
    growthMax: 0.25,
    /** ROIC minus WACC → years at the starting growth rate before it fades. */
    fullGrowthYears: { wide: 5, positive: 3, negative: 0 },
    wideSpread: 0.10,
    /** Borrowing cost read from the accounts, kept inside risk-free + these. */
    debtSpreadMin: 0,
    debtSpreadMax: 0.06,
    /** Used when the accounts show no usable tax rate, and as the ceiling's fallback. */
    statutoryTax: 0.21,
    taxMax: 0.35,
  },
  beta: { months: 60, minMonths: 36, min: 0.7, max: 1.8 },
  normal: {
    years: 3,
    /** A year with a missing figure is skipped, but nothing older than this is used. */
    lookbackYears: 5,
    minYears: 2,
    cyclicalYears: 10,
    cyclicalMinYears: 7,
  },
  pe: { max: 100, months: 60, minMonths: 24 },
  /** Price to adjusted funds from operations, for property trusts. */
  pAffo: { max: 60, months: 60, minMonths: 24 },
  evSales: { max: 50 },
  evEbitda: { max: 50 },
  /** Price to sales and price to book, one point per fiscal year. */
  yearly: { max: 50, years: 5, minYears: 3, reportedAfterDays: 60, priceWithinDays: 45 },
  /** Fewer others than this say nothing about a kind of business. */
  quality: { minPeers: 7 },
  peers: {
    min: 5,
    /** Leading SIC digits tried in turn until enough companies match. */
    sicDigits: [4, 3, 2],
  },
  residualIncome: { years: 10, payoutMax: 1 },
  category: {
    /** Starting growth at or above this is "fast". */
    fastGrowth: 0.15,
    /** Mining, oil and gas, refining, bulk chemicals, metals, vehicles. */
    cyclicalSic: [[1000, 1499], [2810, 2829], [2860, 2879], [2900, 2999], [3300, 3399], [3711, 3716]] as const,
    /** Or: revenue fell this much in this many of the last ten fiscal years. */
    cyclicalDrop: 0.10,
    cyclicalDrops: 2,
    /** Banks, lenders, brokers and insurers: cash flow is their stock in trade. */
    financialSic: [[6000, 6499]] as const,
    reitSic: [[6798, 6798]] as const,
    /** Shells and blank-cheque funds file accounts but run no business. */
    shellSic: [[6770, 6770]] as const,
  },
  weights: {
    'fast-growth': { dcf: 0.5, 'own-pe': 0.2, 'sector-pe': 0.3 },
    steady: { dcf: 0.4, 'own-pe': 0.4, 'sector-pe': 0.2 },
    cyclical: { dcf: 0.3, 'own-pe': 0.4, 'sector-pe': 0.3 },
    financial: { 'residual-income': 0.4, 'own-pe': 0.4, 'sector-pe': 0.2 },
    reit: { 'own-paffo': 0.5, 'sector-paffo': 0.5 },
    'unprofitable-growth': { dcf: 0.5, 'sector-ev-sales': 0.5 },
  } satisfies Record<Category, Partial<Record<MethodId, number>>>,
  /** A stand-in counts for less than any method it stands beside. */
  backupWeights: { 'own-ps': 0.15, 'sector-ps': 0.1, 'sector-ev-sales': 0.1, 'own-pb': 0.15, 'sector-pb': 0.1 } satisfies Partial<Record<MethodId, number>>,
  calibration: { minAdjust: 0.5, maxAdjust: 2, minSamples: 200 },
  /** Fewer than this and the stand-ins are tried; one alone is shown as a rough figure. */
  minMethods: 2,
  /**
   * Highest method over lowest method. Beyond this the figure is no longer an average
   * of them all (see `blendMethods`), and it is shown as rough together with its range.
   */
  maxSpread: 2,
  /**
   * One rule hands over to the other between these two ratios. A single limit would
   * let the figure leap when the price moved by a few cents.
   */
  handOver: {
    /** A recipe's answer over the price, or under it: from the recipe alone to every method. */
    stray: [1.1, 2],
    /** Highest method over lowest: from their average to the share's own past. */
    spread: [1.6, 2.4],
    /** Its own past over the price: to the weighted middle of all methods. */
    past: [1.6, 2.4],
  },
  /** Past quarter ends a share's usual gap to the market's going rate is read from (relative.ts). */
  relative: { quarters: 12, minQuarters: 6 },
  /** A figure this many times above or below the price carries a warning of its own. */
  farFromPrice: 3,
  /** The band's width grows with the square root of the share's own yearly swing. */
  band: { share: 0.5, months: 60, minMonths: 24 },
  /**
   * A quarter that ended longer ago than this is not "latest": the next report is
   * overdue, or the regulator's data has not caught up with it.
   */
  staleDays: 200,
  /** Older than `staleDays` is still used, and said to be; older than this is not. */
  maxStaleDays: 460,
  reverseDcf: { min: -0.3, max: 0.6, tolerance: 1e-4, iterations: 60, tellingGap: 0.05 },
} as const;
