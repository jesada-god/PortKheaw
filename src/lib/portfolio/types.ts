export const transactionTypes = [
  'acquisition',
  'disposal',
  'initial_position',
  'dividend',
  'deposit',
  'withdrawal',
  'fee',
  'adjustment',
  'transfer_out',
  'transfer_in',
  'buy_to_open',
  'sell_to_close',
  'sell_to_open',
  'buy_to_close',
  'exercise',
  'assignment',
  'expired',
  /** แตกหุ้น/รวมหุ้น: `quantity` shares after for every `price` shares before. Needs 202612240001. */
  'split',
] as const;

export type PortfolioTransactionType = typeof transactionTypes[number];
export type OptionTransactionType = Extract<PortfolioTransactionType,
  'buy_to_open' | 'sell_to_close' | 'sell_to_open' | 'buy_to_close' | 'exercise' | 'assignment' | 'expired'>;
export type OptionSide = 'long' | 'short';
export type OptionKind = 'call' | 'put';
export type PortfolioType = 'STOCK' | 'OPTION' | 'LEGACY';

export interface PortfolioTransaction {
  id: string;
  portfolioId: string;
  type: PortfolioTransactionType;
  symbol: string | null;
  quantity: string | null;
  price: string | null;
  amount: string | null;
  originalAmount?: string | null;
  originalCurrency?: 'THB' | 'USD';
  fxRateAtTransaction?: string | null;
  normalizedAmountUsd?: string | null;
  normalizedPriceUsd?: string | null;
  fee?: string | null;
  normalizedFeeUsd?: string | null;
  /**
   * How the fee on this row was entered, not a second fee. `fee` is always the
   * whole order's, so every calculation reads that and this reads as 'total' on
   * every row written before the fee box existed.
   */
  feeMode?: 'total' | 'per_contract';
  broker?: string | null;
  occurredAtTime?: string;
  underlyingSymbol?: string | null;
  contractSymbol?: string | null;
  optionKind?: OptionKind | null;
  optionSide?: OptionSide | null;
  strikePrice?: string | null;
  expirationDate?: string | null;
  multiplier?: string | null;
  transferId?: string | null;
  counterpartyPortfolioId?: string | null;
  /**
   * Every leg of one move shares this. A move of three holdings and some cash is
   * eight rows across two portfolios and one `transferGroupId`.
   */
  transferGroupId?: string | null;
  /**
   * The cost basis travelling with an asset leg, in canonical USD, and `null` on
   * a cash leg. Deliberately not `amount`: `amount` is what every cash reader in
   * the codebase treats as money moving, and an asset transfer moves no cash.
   */
  transferCostBasisUsd?: string | null;
  /** When the transferred position was originally acquired, carried across. */
  transferAcquiredAt?: string | null;
  /**
   * Portfolio names as they read at transfer time. They survive the purge of the
   * portfolio they name, which is the only reason a destination can still say
   * where its shares came from once the source is gone.
   */
  transferSourceName?: string | null;
  transferDestinationName?: string | null;
  occurredAt: string;
  note: string | null;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioRecord {
  id: string;
  name: string;
  type: PortfolioType;
  isLegacy: boolean;
  archivedAt: string | null;
  /**
   * Set only on a soft-deleted portfolio, which no ordinary read ever returns.
   * Kept on the record so the one surface that *does* list them — recently
   * deleted — reads the same shape as everything else.
   */
  deletedAt: string | null;
  purgeAfter: string | null;
  targetValueUsd: number | null;
  targetDate: string | null;
  baseCurrency: 'THB' | 'USD';
  transactions: PortfolioTransaction[];
}

/** A portfolio inside its recovery window, listed without its ledger. */
export interface DeletedPortfolioSummary {
  id: string;
  name: string;
  type: PortfolioType;
  deletedAt: string;
  purgeAfter: string;
}

/**
 * What a reset actually cleared. Counted by the database as it deleted, so a
 * second reset of the same portfolio honestly reports zeros rather than
 * repeating the first one's numbers.
 */
export interface PortfolioResetOutcome {
  transactionsRemoved: number;
  optionPositionsRemoved: number;
  optionTargetsRemoved: number;
  goalCleared: boolean;
}

export interface PortfolioGoal {
  targetValueUsd: number | null;
  targetDate: string | null;
}

export interface GoalProgress {
  progressPercent: number | null;
  remainingAmount: number | null;
  status: 'unset' | 'unavailable' | 'negative' | 'tracking' | 'reached';
  reason: string | null;
}

export interface HoldingSummary {
  symbol: string;
  quantity: number;
  averageCost: number;
  costBasis: number;
  marketPrice: number | null;
  marketValue: number | null;
  realizedGain: number;
  unrealizedGain: number | null;
  allocation: number;
  priceCached: boolean;
  priceStale: boolean;
  priceSource: string | null;
  priceAsOf: string | null;
  todayChange: number | null;
  todayChangePercent: number | null;
  /**
   * WHERE the day figure came from, and which completed session it is about.
   *
   * `todayChangeSource` is `'live'` while the market is trading and `'snapshot'`
   * once it is not; `todayChangeAsOf` carries the trading date of a snapshot
   * basis and is null for a live one, because a live figure is about right now
   * and dating it would be wrong rather than merely redundant. Both are null
   * when the figure itself could not be computed.
   *
   * These exist so the UI can SAY which day it is showing. Without them a
   * reader cannot tell Friday's close from a live Monday tick, and the card
   * used to resolve that by deleting the row.
   */
  todayChangeAsOf: string | null;
  todayChangeSource: import('./day-change').DayChangeSource | null;
  lots: HoldingLot[];
  transactions: PortfolioTransaction[];
}

export interface HoldingLot {
  transactionId: string;
  occurredAt: string;
  originalQuantity: number;
  remainingQuantity: number;
  unitCost: number;
  remainingCost: number;
  fee: number;
  broker: string | null;
}

export interface PortfolioSummary {
  holdings: HoldingSummary[];
  cashBalance: number;
  marketValue: number | null;
  costBasis: number;
  realizedGain: number;
  unrealizedGain: number | null;
  totalValue: number | null;
  equityMarketValue: number | null;
  optionsMarketValue: number | null;
  optionRemainingCost: number;
  netDepositedCapital: number;
  netTransferredCapital: number;
  totalGain: number | null;
  /** Gain of the current investment cycle — see `calculatePortfolio`. */
  totalGainPercent: number | null;
  /**
   * What `totalGainPercent` is measured against: the most capital the current
   * cycle has held. Optional only so hand-built fixtures stay valid; every
   * calculated summary carries it.
   */
  returnBasis?: number;
  /** Set when `totalGainPercent` is growth without deposits and withdrawals — see `growth.ts`. */
  growth?: PortfolioGrowth;
  /** How many transactions, in ledger order, belong to cycles already closed off. */
  closedTransactionCount?: number;
  /** Profit (or loss) closed off by earlier cycles, kept out of `totalGain`. */
  previousCyclesGain?: number;
  /** When the current cycle began, or null if the portfolio never went flat. */
  cycleStartedAt?: string | null;
  /** Investment cycles already closed off, oldest first. */
  cycles?: PortfolioCycle[];
  /** Realized money per calendar year, newest first. */
  realizedByYear?: RealizedYear[];
  todayChange: number | null;
  todayChangePercent: number | null;
  /** See {@link HoldingSummary.todayChangeAsOf}; reconciled across every position. */
  todayChangeAsOf: string | null;
  todayChangeSource: import('./day-change').DayChangeSource | null;
  optionPositions: import('./options/types').OptionPositionSummary[];
  hasMissingPrices: boolean;
}

export interface MarketPriceInput {
  price: string | number;
  previousClose?: string | number | null;
  cached?: boolean;
  stale?: boolean;
  asOf?: string | null;
  source?: string | null;
  /**
   * The most recent captured close for this symbol, when one has been loaded.
   *
   * Optional, and absent is not an error: a caller that has no snapshot store
   * (the transfer preview, a cash-only calculation) passes quotes exactly as it
   * always did and gets the live behaviour it always got.
   */
  daySnapshot?: import('./day-change').DaySnapshotInput | null;
}

/**
 * Growth locked in up to the last deposit or withdrawal, and what the portfolio was
 * worth right after it. Worth V now, it has grown by `factor × V / base − 1`.
 */
export interface PortfolioGrowth {
  factor: number;
  base: number;
}

/** One finished investment cycle: from its start until the portfolio went flat. */
export interface PortfolioCycle {
  startedAt: string;
  endedAt: string;
  /** What the cycle made or lost, in USD. */
  gain: number;
  /** The most capital the cycle held — the base its percentage is read against. */
  peak: number;
}

/** Money locked in during one calendar year, in USD. */
export interface RealizedYear {
  year: string;
  /** Gain or loss on shares sold. */
  trades: number;
  /** Gain or loss on contracts closed, exercised, assigned or expired. */
  options: number;
  /** Dividends, before tax. */
  dividends: number;
  /** Broker fees not tied to a trade. */
  fees: number;
  /** Dividend tax withheld at source. */
  withholdingTax: number;
  /** trades + options + dividends − fees − withholdingTax. */
  total: number;
}
