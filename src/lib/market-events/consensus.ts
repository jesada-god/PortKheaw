import { z } from 'zod';
import consensusFile from '@/src/data/market-event-consensus.json';
import { claimsWeekEnding, utcDayOf } from './release-figures';
import { addDays } from './time';
import { marketEventKindSchema, type MarketEvent, type MarketEventKind } from './types';

/**
 * WHAT THE MARKET EXPECTED — typed in by hand from the news, each with its link.
 *
 * biquote has a forecast field and it is not used: checked against news, it
 * differed from consensus for 11 of 14 releases. The same file can also hold a
 * published number biquote never carried.
 *
 * How to fill it in: `docs/market-events-figures.md`.
 */
const dateKey = z.iso.date();
const figureSchema = z.strictObject({
  value: z.number().finite(),
  unit: z.enum(['%', 'K']),
  /** The publisher, as shown on the page. */
  source: z.string().trim().min(1).max(24),
  url: z.url({ protocol: /^https$/ }),
  publishedOn: dateKey,
});
const entrySchema = z.strictObject({
  kind: marketEventKindSchema,
  /** US date of the release. */
  releaseDate: dateKey,
  period: z.string().min(1),
  consensus: figureSchema.optional(),
  actual: figureSchema.optional(),
});
export const consensusFileSchema = z.object({ schemaVersion: z.literal(1), entries: z.array(entrySchema) });

export type ConsensusFigure = z.infer<typeof figureSchema>;
export type ConsensusEntry = z.infer<typeof entrySchema>;

/* All or nothing, like the calendar: half a file looks exactly like a whole one. */
const parsed = consensusFileSchema.safeParse(consensusFile);
if (!parsed.success) console.error('[market-events] market-event-consensus.json is not valid; no consensus is shown');
export const CONSENSUS_ENTRIES: readonly ConsensusEntry[] = parsed.success ? parsed.data.entries : [];

export function findConsensusEntry(
  event: MarketEvent,
  entries: readonly ConsensusEntry[] = CONSENSUS_ENTRIES,
): ConsensusEntry | null {
  const day = utcDayOf(event.at);
  return entries.find((entry) => entry.kind === event.kind && entry.releaseDate === day) ?? null;
}

/** The unit, and the decimals the agency publishes. */
export const CONSENSUS_FORMAT: Record<MarketEventKind, { unit: ConsensusFigure['unit']; digits: number }> = {
  CPI: { unit: '%', digits: 1 },
  PPI: { unit: '%', digits: 1 },
  PCE: { unit: '%', digits: 1 },
  GDP: { unit: '%', digits: 1 },
  FOMC: { unit: '%', digits: 2 },
  NFP: { unit: 'K', digits: 0 },
  JOBLESS_CLAIMS: { unit: 'K', digits: 0 },
};

/** Beyond these the number was typed in another unit: 190000 for 190K. */
const LARGEST = { '%': 50, K: 10_000 } as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** What `period` must say. The calendar calls most claims reports just "weekly". */
export function periodOf(event: MarketEvent): string {
  if (event.kind !== 'JOBLESS_CLAIMS') return event.referencePeriod;
  const [year, month, day] = claimsWeekEnding(utcDayOf(event.at)).split('-').map(Number);
  return `week ending ${MONTHS[month - 1]} ${day}, ${year}`;
}

/** Every mistake in the file, in words the person who typed it can act on. */
export function consensusProblems(file: unknown, events: readonly MarketEvent[]): string[] {
  const result = consensusFileSchema.safeParse(file);
  if (!result.success) {
    return result.error.issues.map((issue) => `รูปแบบไฟล์ผิดที่ ${issue.path.join('.') || 'ต้นไฟล์'}: ${issue.message}`);
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of result.data.entries) {
    const name = `${entry.kind} ${entry.releaseDate}`;
    const report = (problem: string) => problems.push(`${name}: ${problem}`);
    if (seen.has(name)) report('มีซ้ำ');
    seen.add(name);
    if (!entry.consensus && !entry.actual) report('ไม่มีทั้ง consensus และ actual');

    const event = events.find((item) => item.kind === entry.kind && utcDayOf(item.at) === entry.releaseDate);
    if (!event) report('ไม่มีรายการนี้ในปฏิทิน ตรวจประเภทและวันประกาศ (ตามวันสหรัฐ)');
    else if (entry.period !== periodOf(event)) report(`period ต้องเป็น "${periodOf(event)}"`);

    const { unit, digits } = CONSENSUS_FORMAT[entry.kind];
    for (const field of ['consensus', 'actual'] as const) {
      const figure = entry[field];
      if (!figure) continue;
      if (figure.unit !== unit) report(`${field} ต้องใช้หน่วย ${unit}`);
      else if (Math.abs(figure.value) > LARGEST[unit]) report(`${field} ${figure.value} มากเกินไปสำหรับหน่วย ${unit}`);
      if (Number(figure.value.toFixed(digits)) !== figure.value) report(`${field} มีทศนิยมได้ไม่เกิน ${digits} ตำแหน่ง`);
    }
    // News of the release still quotes the forecast made before it; a later story may quote a newer one.
    if (entry.consensus && entry.consensus.publishedOn > addDays(entry.releaseDate, 1)) {
      report('ข่าว consensus ออกหลังวันประกาศเกิน 1 วัน');
    }
    if (entry.actual && entry.actual.publishedOn < entry.releaseDate) report('ข่าว actual ออกก่อนวันประกาศ');
  }
  return problems;
}

export const UPCOMING_DAYS = 14;

/** What still has to be typed in. `hasActual` answers for biquote. */
export function consensusGaps(
  now: Date,
  events: readonly MarketEvent[],
  hasActual: (event: MarketEvent) => boolean,
  entries: readonly ConsensusEntry[] = CONSENSUS_ENTRIES,
): { withoutConsensus: MarketEvent[]; withoutActual: MarketEvent[] } {
  const start = now.valueOf();
  const end = start + UPCOMING_DAYS * 86_400_000;
  return {
    withoutConsensus: events.filter((event) => {
      const at = Date.parse(event.at);
      return at > start && at <= end && !findConsensusEntry(event, entries)?.consensus;
    }),
    withoutActual: events.filter((event) =>
      Date.parse(event.at) <= start && !findConsensusEntry(event, entries)?.actual && !hasActual(event)),
  };
}
