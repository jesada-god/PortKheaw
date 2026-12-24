import consensusFile from '@/src/data/market-event-consensus.json';
import { MARKET_EVENTS } from '@/src/lib/market-events/calendar';
import {
  CONSENSUS_FORMAT, consensusGaps, consensusProblems, periodOf, UPCOMING_DAYS,
} from '@/src/lib/market-events/consensus';
import { findReleaseRow, utcDayOf, type ReleaseRow } from '@/src/lib/market-events/release-figures';
import { fetchReleaseRows } from '@/src/lib/market-events/release-figures-provider';
import type { MarketEvent } from '@/src/lib/market-events/types';

/**
 * `npm run consensus:missing` — what still has to be typed into
 * `src/data/market-event-consensus.json`, and what is wrong with it already.
 * Read-only: it asks biquote which releases have a number and writes nothing.
 */
const now = new Date();
const PARALLEL = 4;

const days = [...new Set(MARKET_EVENTS.filter((event) => Date.parse(event.at) <= now.valueOf())
  .map((event) => utcDayOf(event.at)))];
const rowsByDay = new Map<string, ReleaseRow[] | null>();
for (let start = 0; start < days.length; start += PARALLEL) {
  await Promise.all(days.slice(start, start + PARALLEL).map(async (day) => {
    rowsByDay.set(day, await fetchReleaseRows(day).catch(() => null));
  }));
}

const { withoutConsensus, withoutActual } = consensusGaps(now, MARKET_EVENTS, (event) => {
  const rows = rowsByDay.get(utcDayOf(event.at));
  return Boolean(rows) && (findReleaseRow(event, rows!)?.actual ?? null) !== null;
});

const line = (event: MarketEvent) =>
  `  ${utcDayOf(event.at)}  ${event.kind.padEnd(14)}  หน่วย ${CONSENSUS_FORMAT[event.kind].unit}  ${periodOf(event)}`;
const section = (title: string, events: readonly MarketEvent[], note: (event: MarketEvent) => string = () => '') => {
  console.log(`\n${title} (${events.length})`);
  for (const event of events) console.log(line(event) + note(event));
  if (events.length === 0) console.log('  ไม่มี');
};

console.log('วันที่ทั้งหมดเป็นวันตามเวลาสหรัฐ');
section(`ยังไม่มี consensus ใน ${UPCOMING_DAYS} วันข้างหน้า`, withoutConsensus);
section('ประกาศแล้วแต่ไม่มีตัวเลขจริง', withoutActual, (event) =>
  (rowsByDay.get(utcDayOf(event.at)) === null ? '  (อ่าน biquote ไม่ได้ หรือเก่ากว่าราว 90 วัน)' : ''));

const lastDay = utcDayOf(MARKET_EVENTS[MARKET_EVENTS.length - 1].at);
if (Date.parse(lastDay) < now.valueOf() + UPCOMING_DAYS * 86_400_000) {
  console.log(`\nปฏิทินมีรายการถึง ${lastDay} เท่านั้น รายการหลังจากนั้นต้องเพิ่มใน market-events.json ก่อน`);
}

const problems = consensusProblems(consensusFile, MARKET_EVENTS);
if (problems.length > 0) {
  console.log(`\nต้องแก้ในไฟล์ (${problems.length})`);
  for (const problem of problems) console.log(`  ${problem}`);
  process.exitCode = 1;
}
