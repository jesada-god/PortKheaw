/**
 * Supply & Demand zones: the single data contract shared by the zone engine,
 * the chart overlay and the "โซนรับ–ต้าน" card. Every consumer reads these
 * fields as-is, so the chart and the card can never disagree about a zone.
 */

/** Which side of the accepted price a zone sits on, decided fresh on every price. */
export type ZoneRole = 'supply' | 'demand' | 'active';

/** Which side the zone was born on (swing high / bearish OB → supply, and vice versa). */
export type ZoneOrigin = 'supply' | 'demand';

export type ConfluenceTag =
  | 'OB'
  | 'FVG'
  | 'FLIP'
  | 'VPVR_HVN'
  | 'POC'
  | 'CALL_WALL'
  | 'PUT_WALL'
  | 'MAX_PAIN';

export type ZoneStrengthLabel = 'แข็งแรงมาก' | 'แข็งแรง' | 'ปานกลาง' | 'อ่อนแอ';

export type ZoneScorePartId =
  | 'base'
  | 'freshness'
  | 'hold-rate'
  | 'order-block'
  | 'departure'
  | 'vpvr'
  | 'options';

/** One additive term of the confluence score, so the card can explain the number. */
export interface ZoneScorePart {
  id: ZoneScorePartId;
  label: string;
  points: number;
}

export interface SRZone {
  id: string;
  role: ZoneRole;
  origin: ZoneOrigin;
  /** 1, 2, 3 within its role, nearest to the accepted price first. */
  rank: number;
  low: number;
  high: number;
  mid: number;
  /** Signed % from the edge nearest the accepted price; 0 when price is inside. */
  distancePct: number;
  /**
   * 0–100 confluence tally. Kept for research and ranking ties only: the
   * walk-forward backtest (scripts/sr-zone-backtest.ts) found no edge over a
   * matched null, so the UI does not display it.
   */
  score: number;
  strengthLabel: ZoneStrengthLabel;
  touches: number;
  heldCount: number;
  brokenCount: number;
  /** 1 while the newest test has not played out yet, otherwise 0. */
  pendingCount: number;
  /** Holds ÷ finished tests; `null` while none has finished. */
  holdRatePct: number | null;
  /** ISO timestamp of the LAST bar inside the zone, `null` for a zone never re-tested. */
  lastTestedDate: string | null;
  /** ISO timestamp of the candle the zone was born from. */
  createdDate: string;
  confluences: ConfluenceTag[];
  isFresh: boolean;
  isFlipped: boolean;
  /** How many candidate zones were clustered into this box. */
  mergedCount: number;
  scoreBreakdown: ZoneScorePart[];
}

/** A finalized OHLC bar; `time` is epoch seconds. */
export interface ZoneBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface SupplyDemandConfig {
  /** Bars left/right a swing must dominate (fractal). */
  pivotLeft: number;
  pivotRight: number;
  atrPeriod: number;
  /** Zone thickness clamp, in ATR multiples. */
  minThicknessAtr: number;
  maxThicknessAtr: number;
  /** Candidates closer than this (ATR multiple) collapse into one box. */
  mergeGapAtr: number;
  /** A merge that would make the box taller than this (ATR multiple) is refused. */
  maxMergedThicknessAtr: number;
  /** Impulse candle body must exceed this ATR multiple to seed an Order Block. */
  impulseBodyAtr: number;
  /** How far back from the impulse the last opposite candle may sit. */
  orderBlockLookback: number;
  /** Departure counts as strong when price travels this ATR multiple away... */
  departureAtr: number;
  /** ...within this many bars of the zone's candle. */
  departureBars: number;
  touchCooldownBars: number;
  validationBars: number;
  maxPerSide: number;
}

/** A zone's price-independent geometry and history. Rebuilt only when bars change. */
export interface DetectedZone {
  id: string;
  origin: ZoneOrigin;
  low: number;
  high: number;
  createdIndex: number;
  createdTime: number;
  touches: number;
  heldCount: number;
  brokenCount: number;
  pendingCount: number;
  lastTestedTime: number | null;
  hasOrderBlock: boolean;
  strongDeparture: boolean;
  mergedCount: number;
}

export type SupplyDemandDetection =
  | { status: 'available'; atr: number; zones: DetectedZone[]; dataPoints: number }
  | { status: 'unavailable'; reason: string; dataPoints: number };

/** Optional confluence inputs; each is used only when the caller already has it. */
export interface ZoneConfluenceInput {
  volumeProfile?: {
    poc: number;
    hvn: readonly { priceLow: number; priceHigh: number }[];
  } | null;
  optionWalls?: {
    callWall?: number | null;
    putWall?: number | null;
    maxPain?: number | null;
  } | null;
}

export type SupplyDemandResult =
  | {
    status: 'available';
    currentPrice: number;
    atr: number;
    /** Ordered top → bottom by price: supply (highest first), active, demand. */
    zones: SRZone[];
    supply: SRZone[];
    demand: SRZone[];
    active: SRZone | null;
    methodology: string;
  }
  | { status: 'unavailable'; reason: string };
