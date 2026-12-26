import { boardInstrumentByKey, type BoardKey } from './board-catalog';
import type { MarketBoard, MarketHeadline } from './board-types';
import { boardDate, boardMove } from './board-words';
import { ovRegime } from './regime';
import type { OvIndexKey } from './types';

/**
 * WHAT THE STOCK MARKET DID, IN ONE LINE A READER CAN CHECK.
 *
 * Every word comes from the four index cards directly under it: an index is
 * "ขึ้น" exactly when its card is green. There is no score, and nothing here
 * says why. When an index the sentence needs is missing or belongs to another
 * day, the sentence says so instead of describing the ones that are left.
 */

const INDICES: ReadonlyArray<{ key: BoardKey; word: string }> = [
  { key: 'SPX', word: 'S&P 500' },
  { key: 'NDX', word: 'หุ้นเทค' },
  { key: 'DJI', word: 'Dow' },
  { key: 'RUT', word: 'หุ้นเล็ก' },
];

/** Thai runs together; only a Latin name, a digit or a closing bracket takes a space beside it. */
function say(...parts: readonly string[]): string {
  return parts.filter(Boolean).reduce((text, part) => (
    text && (/[A-Za-z0-9)]$/.test(text) || /^[A-Za-z0-9]/.test(part)) ? `${text} ${part}` : text + part
  ), '');
}

function list(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : say(words.slice(0, -1).join(' '), 'และ', words.at(-1)!);
}

/** "วันนี้" only when it is still that trading day in New York. */
function dayWord(board: MarketBoard): string {
  return board.expectedSessionDate === board.exchangeDate || !board.expectedSessionDate
    ? 'วันนี้'
    : `วันทำการล่าสุด (${boardDate(board.expectedSessionDate)})`;
}

const BACKDROP: ReadonlyArray<{ key: OvIndexKey & BoardKey; word: string }> = [
  { key: 'VIX', word: 'ความกังวล' },
  { key: 'US10Y', word: 'ดอกเบี้ย' },
  { key: 'DXY', word: 'ดอลลาร์' },
];
const BACKDROP_MOVE = { up: 'เพิ่มขึ้น', down: 'ลดลง', flat: 'ทรงตัว' } as const;

/**
 * The three markets that usually push on shares, and what they add up to.
 *
 * Each word matches the colour of its card; the verdict is the product's
 * existing weighted rule (`regime.ts`). It describes a usual relationship, not
 * the cause of today's move, and it is left out unless all three can be read.
 */
function backdrop(board: MarketBoard): string | null {
  const read = BACKDROP.map(({ key, word }) => {
    const item = board.items[key];
    // The dollar trades past the US close, so only its freshness is its own.
    const current = item && (key === 'DXY' || item.priceDate === board.expectedSessionDate);
    const day = current ? item.series['1D'] : null;
    return { key, word, day, move: boardMove(boardInstrumentByKey(key), day) };
  });
  const words: string[] = [];
  for (const { word, move } of read) {
    if (move === 'unknown') return null;
    words.push(`${word}${BACKDROP_MOVE[move]}`);
  }
  if (read.every((item) => item.move === 'flat')) return 'ความกังวล ดอกเบี้ย และดอลลาร์แทบไม่ขยับ';
  const { regime } = ovRegime(read.map(({ key, word, day }) => ({
    key, symbol: boardInstrumentByKey(key).symbol, labelTh: word, proxyLabelTh: null,
    value: day!.points.at(-1)![1], comparisonClose: day!.basePrice,
    changePercent: day!.changePercent, asOf: board.items[key]!.asOf,
  })));
  if (regime === null) return null;
  const verdict = regime === 'risk_on'
    ? 'โดยรวมเป็นผลดีต่อหุ้น'
    : regime === 'risk_off' ? 'โดยรวมกดดันหุ้น' : 'โดยรวมยังไม่บอกทิศทางชัด';
  return `${words.join(' ')} ${verdict}`;
}

export function buildHeadline(board: MarketBoard): MarketHeadline {
  const read = INDICES.map(({ key, word }) => {
    const item = board.items[key];
    const day = item && item.priceDate === board.expectedSessionDate ? item.series['1D'] : null;
    return { word, percent: day?.changePercent ?? null, move: boardMove(boardInstrumentByKey(key), day) };
  });
  if (read.some((item) => item.move === 'unknown')) {
    return { title: 'ข้อมูลดัชนีวันนี้ยังมาไม่ครบ จึงยังสรุปภาพรวมไม่ได้', detail: null };
  }

  const when = dayWord(board);
  const of = (move: 'up' | 'down' | 'flat') => read.filter((item) => item.move === move).map((item) => item.word);
  const [up, down, flat] = [of('up'), of('down'), of('flat')];
  const sorted = [...read].sort((left, right) => right.percent! - left.percent!);
  const still = flat.length ? ` ${say('ส่วน', list(flat), 'แทบไม่ขยับ')}` : '';

  let title: string;
  if (up.length === read.length) title = say(when, 'หุ้นสหรัฐฯ ขึ้นทั้ง 4 ดัชนี นำโดย', sorted[0]!.word);
  else if (down.length === read.length) title = say(when, 'หุ้นสหรัฐฯ ลงทั้ง 4 ดัชนี ลงมากสุดคือ', sorted.at(-1)!.word);
  else if (flat.length === read.length) title = say(when, 'หุ้นสหรัฐฯ แทบไม่ขยับทั้ง 4 ดัชนี');
  // "ปรับลง", not "ลง": "หุ้นเล็กลง" also reads as "the shares got smaller".
  else if (up.length && down.length) title = `${say(when, 'ตลาดไปคนละทาง:')} ${say(list(up), 'ขึ้น')} ${say('แต่', list(down), 'ปรับลง')}${still}`;
  else if (up.length) title = `${say(when, list(up), 'ขึ้น')}${still}`;
  else title = `${say(when, list(down), 'ปรับลง')}${still}`;
  return { title, detail: backdrop(board) };
}
