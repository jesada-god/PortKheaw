import { moveOf, type Move } from '@/src/lib/presentation/move';
import type { BoardInstrument } from './board-catalog';
import type { BoardItem, BoardRange, BoardSeries } from './board-types';

/** Every sentence and number format the market board prints, in one place. */

export const NO_DATA = 'ยังไม่มีข้อมูล';

/** A yield moving less than this many percentage points did not really move. */
export const FLAT_YIELD_POINTS = 0.01;

export const RANGE_LABEL: Readonly<Record<BoardRange, string>> = {
  '1D': 'วันนี้', '1W': '1 สัปดาห์', '1M': '1 เดือน', '1Y': '1 ปี',
};

/**
 * Which way the NUMBER went. Green is up and red is down for every market, VIX
 * included; what a move means is said in words, never in colour.
 */
export function boardMove(instrument: Pick<BoardInstrument, 'kind'>, series: BoardSeries | null): Move {
  if (!series) return 'unknown';
  if (instrument.kind !== 'yield') return moveOf(series.changePercent);
  if (Math.abs(series.change) < FLAT_YIELD_POINTS - 1e-9) return 'flat';
  return series.change > 0 ? 'up' : 'down';
}

export function boardNumber(instrument: Pick<BoardInstrument, 'kind' | 'digits'>, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return NO_DATA;
  const text = value.toLocaleString('en-US', {
    minimumFractionDigits: instrument.digits, maximumFractionDigits: instrument.digits,
  });
  return instrument.kind === 'yield' ? `${text}%` : text;
}

/** `+0.58%`, or for a yield the two yields themselves: a % of a % misleads. */
export function boardChange(instrument: BoardInstrument, series: BoardSeries | null): string {
  if (!series) return NO_DATA;
  if (instrument.kind === 'yield') {
    const from = boardNumber(instrument, series.basePrice);
    const to = boardNumber(instrument, series.points.at(-1)![1]);
    return `จาก ${from} เป็น ${to}`;
  }
  const percent = Math.abs(series.changePercent) < 0.005 ? 0 : series.changePercent;
  return `${percent > 0 ? '+' : ''}${percent.toFixed(2)}%`;
}

/** What the move means, only where the number alone is easy to misread. */
export function boardMeaning(instrument: BoardInstrument, series: BoardSeries | null): string | null {
  const move = boardMove(instrument, series);
  if (move !== 'up' && move !== 'down') return null;
  if (instrument.key === 'VIX') return move === 'up' ? 'ตลาดกังวลมากขึ้น' : 'ตลาดกังวลน้อยลง';
  if (instrument.key === 'USDTHB') return move === 'up' ? 'บาทอ่อนลง' : 'บาทแข็งขึ้น';
  return null;
}

const TIME = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const DAY = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
const DATE_ONLY = new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const DATE_WITH_YEAR = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
});

/** `02:19 น.`, with the date in front when it is not today in Bangkok. */
export function boardTime(iso: string, now: string): string {
  const at = new Date(iso);
  const clock = `${TIME.format(at)} น.`;
  const day = DAY.format(at);
  return day === DAY.format(new Date(now)) ? clock : `${day} ${clock}`;
}

/** An exchange date such as `2026-12-22`, which is not an instant. */
export function boardDate(date: string, withYear = false): string {
  return (withYear ? DATE_WITH_YEAR : DATE_ONLY).format(new Date(`${date}T12:00:00Z`));
}

/** The label for one point under the reader's finger. */
export function boardPointTime(seconds: number, range: BoardRange, now: string): string {
  const iso = new Date(seconds * 1_000).toISOString();
  return range === '1D' ? boardTime(iso, now) : boardDate(iso.slice(0, 10), range === '1Y');
}

const SESSION_WORD = { open: 'ตลาดเปิด', closed: 'ตลาดปิด', always: 'ซื้อขาย 24 ชั่วโมง' } as const;

function delayText(item: BoardItem): string | null {
  return item.delayMinutes !== null && item.delayMinutes >= 3 ? `ช้าประมาณ ${item.delayMinutes} นาที` : null;
}

/** `ราคาเมื่อ 02:19 น. · ช้าประมาณ 15 นาที · ตลาดเปิด` */
export function boardStatusLine(item: BoardItem, now: string): string {
  if (!item.asOf) return NO_DATA;
  return [
    item.status === 'saved'
      ? `ดึงราคาใหม่ไม่ได้ นี่คือราคาล่าสุดเมื่อ ${boardTime(item.asOf, now)}`
      : `ราคาเมื่อ ${boardTime(item.asOf, now)}`,
    delayText(item),
    SESSION_WORD[item.session],
  ].filter(Boolean).join(' · ');
}

/** The same facts, short enough for a card. */
export function boardCardStatus(item: BoardItem, now: string): string {
  if (!item.asOf) return SESSION_WORD[item.session];
  const time = boardTime(item.asOf, now);
  if (item.status === 'saved') return `ราคาล่าสุดเมื่อ ${time}`;
  if (item.session === 'closed') return `ปิดแล้ว · ${time}`;
  return [time, item.delayMinutes !== null && item.delayMinutes >= 3 ? `ช้า ${item.delayMinutes} นาที` : null]
    .filter(Boolean).join(' · ');
}

/** What the percentage on screen is measured against. */
export function boardBaseText(range: BoardRange, series: BoardSeries): string {
  const date = boardDate(series.baseDate, range === '1Y');
  return range === '1D' ? `เทียบราคาปิดวันก่อน (${date})` : `เทียบราคาปิดเมื่อ ${date}`;
}
