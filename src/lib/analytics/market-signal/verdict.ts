import { MARKET_SIGNAL_GATE, MARKET_SIGNAL_THRESHOLDS } from '@/src/config/signal';
import { MARKET_SIGNAL_STATUS, type StatusLevel } from '@/src/lib/presentation/status';
import type { MarketSignalResult, MarketSignalScoreBreakdown, MarketSignalState } from './types';

/**
 * The one conclusion both cards on the stock page print.
 *
 * The summary card used to conclude from the moving-average component alone while
 * the signal card printed the engine's final state, so a page could say "ขาลง"
 * at the top and "SIDEWAYS" further down. Both now read this: the engine's state,
 * and the readings that explain it. Nothing here scores or decides anything.
 */
export interface MarketVerdict {
  level: StatusLevel;
  /** ขาขึ้น / ขาลง / ยังไม่ชัดเจน … */
  label: string;
  /** Why, from this instrument's own readings. */
  reason: string;
}

type Available = Extract<MarketSignalResult, { status: 'available' }>;

const LABEL: Readonly<Record<MarketSignalState, string>> = {
  STRONG_BULLISH: 'ขาขึ้นชัดเจน',
  BULLISH: 'ขาขึ้น',
  SIDEWAYS: 'ยังไม่ชัดเจน',
  SQUEEZE: 'ยังไม่ชัดเจน',
  OVEREXTENDED: 'ราคาไกลค่าเฉลี่ยมาก',
  BEARISH: 'ขาลง',
  STRONG_BEARISH: 'ขาลงชัดเจน',
};

export const marketStateLabel = (state: MarketSignalState): string => LABEL[state];

const PARTS = [
  ['emaTrend', 'เส้นค่าเฉลี่ยราคา'],
  ['priceStructure', 'จุดสูงต่ำของราคา'],
  ['momentum', 'แรงส่ง'],
] as const satisfies ReadonlyArray<readonly [keyof MarketSignalScoreBreakdown, string]>;

const joinThai = (names: string[]) => names.length < 2 ? names.join('')
  : `${names.slice(0, -1).join(' ')}และ${names.at(-1)}`;

/** The engine's own bar for "this component points somewhere". */
function sides(breakdown: MarketSignalScoreBreakdown) {
  const up: string[] = [];
  const down: string[] = [];
  for (const [id, name] of PARTS) {
    const value = breakdown[id].normalizedScore;
    if (value === null || Math.abs(value) < MARKET_SIGNAL_GATE.conflictMinimumMagnitude) continue;
    (value > 0 ? up : down).push(name);
  }
  return { up, down };
}

export function describeVerdict(signal: Available): MarketVerdict {
  const { state, zones, persistence, gate } = signal;
  const { up, down } = sides(signal.scoreBreakdown);
  const bullish = up.length ? `${joinThai(up)}เป็นขาขึ้น` : null;
  const bearish = down.length ? `${joinThai(down)}เป็นขาลง` : null;
  const direction = state === 'BULLISH' || state === 'STRONG_BULLISH' ? 'up'
    : state === 'BEARISH' || state === 'STRONG_BEARISH' ? 'down' : null;
  const result = (reason: string): MarketVerdict => ({ level: MARKET_SIGNAL_STATUS[state], label: LABEL[state], reason });

  if (state === 'SQUEEZE') return result('ตอนนี้ราคาแกว่งแคบลงกว่าปกติ ยังบอกไม่ได้ว่าจะออกทางไหน');
  if (state === 'OVEREXTENDED') {
    const above = (signal.metrics.ema20DeviationPct ?? 0) >= 0;
    return result(`ราคาอยู่${above ? 'สูง' : 'ต่ำ'}กว่าเส้นค่าเฉลี่ย 20 วันมากผิดปกติ`);
  }

  if (direction !== null) {
    const [own, other] = direction === 'up' ? [bullish, bearish] : [bearish, bullish];
    if (own && other) return result(`${own} แต่${other}`);
    const frame = zones?.zone === 'uptrend' ? 'ราคาอยู่เหนือกรอบใหญ่' : zones?.zone === 'downtrend' ? 'ราคาอยู่ใต้กรอบใหญ่' : null;
    if (own) return result(own);
    if (other) return result(`${frame ?? 'คะแนนรวมให้ทิศนี้'} แต่${other}`);
    return result(frame ?? 'คะแนนรวมให้ทิศนี้ แต่แต่ละด้านยังไม่เด่น');
  }

  /*
   * "ตอนนี้" on every undecided reading: measured over 10,525 sideways calls, price
   * had left the frame far sooner than the label did, so the line may not sound
   * like how this stock simply is.
   */
  if (bullish && bearish) return result(`ตอนนี้${bearish} แต่${bullish}`);
  const lean = bullish ?? bearish;
  const because = persistence?.held ? 'สัญญาณเพิ่งเปลี่ยน ต้องรอให้นิ่งก่อน'
    : zones?.pendingBreakout || zones?.pendingBreakdown ? 'ราคาเพิ่งปิดพ้นกรอบใหญ่ ยังไม่ผ่านเกณฑ์ยืนยัน'
      : zones?.zone === 'sideways' ? 'ราคายังไม่ปิดพ้นกรอบใหญ่'
        : gate?.band === 'neutral' ? 'คะแนนรวมยังไม่ถึงเกณฑ์' : 'หลักฐานรวมยังไม่พอ';
  return result(lean ? `ตอนนี้${lean} แต่${because}` : `ตอนนี้ยังไม่มีด้านไหนเด่น และ${because}`);
}

/**
 * ADX measures how hard price is moving, not which way. When it clears its bar
 * while the verdict names no direction, the two lines look contradictory unless
 * the card says so.
 */
export function strongTrendWithoutDirection(signal: Available): string | null {
  const { adx14 } = signal.metrics;
  if (adx14 === null || adx14 < MARKET_SIGNAL_THRESHOLDS.trendStrength.adxTrendMinimum) return null;
  if (signal.state !== 'SIDEWAYS' && signal.state !== 'SQUEEZE') return null;
  return `ADX ${adx14.toFixed(1)} บอกว่าราคาเคลื่อนไหวแรง แต่ไม่ได้ตัดสินทิศ ข้อสรุปต้องดูด้านอื่นด้วย จึงยังเป็น “${LABEL[signal.state]}”`;
}
