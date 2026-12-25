import 'server-only';

import { recordOpsEvent } from '@/src/lib/ops/record';
import { unstable_cache } from 'next/cache';
import { MARKET_EVENTS } from './calendar';
import { CONSENSUS_ENTRIES, CONSENSUS_FORMAT, findConsensusEntry, type ConsensusEntry } from './consensus';
import {
  findReleaseRow,
  formatReleaseValue,
  RELEASE_SERIES,
  toReleaseFigure,
  utcDayOf,
  type ReleaseFormat,
  type ReleaseNumbers,
  type ReleaseRow,
} from './release-figures';
import { fetchReleaseRows } from './release-figures-provider';
import { buildReleaseOutlook, type ReleaseView } from './release-outlook';
import { RELEASE_ARCHIVE, type ReleaseArchive } from './release-history';
import { periodKeyLabelTh, periodKeyOf } from './release-period';
import type { MarketEvent } from './types';

/**
 * WHEN BIQUOTE IS ASKED, AND WHAT HAPPENS WHEN IT DOES NOT ANSWER.
 *
 * Two layers. A per-instance map answers repeat views; Next's data cache
 * survives between instances and holds the last known values. A refresh that
 * fails never replaces either, and with neither the page renders placeholders.
 *
 * Next serves a stale entry first and refreshes it afterwards. That is wrong in
 * the minutes after a release, so every entry carries `fetchedAt`, and one that
 * is too old by the rules below is refetched before the page is drawn.
 */
const NORMAL_MS = 6 * 60 * 60_000;
const RELEASE_MS = 60_000;
const RELEASE_WINDOW_MS = 30 * 60_000;
const ERROR_MS = 60_000;
/** Earlier periods listed under a release. */
const HISTORY_ROWS = 6;
/** biquote answers about two at a time; a dozen at once ran past the timeout. */
const PARALLEL_FETCHES = 2;

export interface DaySnapshot {
  fetchedAt: number;
  rows: ReleaseRow[];
}

/** The instant a snapshot stops being good enough to show without asking again. */
export function snapshotExpiry(snapshot: DaySnapshot, events: readonly MarketEvent[]): number {
  let expiry = snapshot.fetchedAt + NORMAL_MS;
  for (const event of events) {
    if ((findReleaseRow(event, snapshot.rows)?.actual ?? null) !== null) continue;
    const releasedAt = Date.parse(event.at);
    if (snapshot.fetchedAt < releasedAt) {
      expiry = Math.min(expiry, releasedAt);
    } else if (snapshot.fetchedAt < releasedAt + RELEASE_WINDOW_MS) {
      expiry = Math.min(expiry, snapshot.fetchedAt + RELEASE_MS);
    }
  }
  return expiry;
}

/** The same rules, as the age limit handed to Next before the entry is read. */
export function durableMaxAgeSeconds(now: number, events: readonly MarketEvent[]): number {
  let limit = NORMAL_MS;
  for (const event of events) {
    const since = now - Date.parse(event.at);
    if (since < 0) continue;
    limit = Math.min(limit, since < RELEASE_WINDOW_MS ? RELEASE_MS : since);
  }
  return Math.max(1, Math.floor(limit / 1_000));
}

/**
 * biquote's number wins over a typed one, a typed one over the archive, and
 * biquote's forecast is never read.
 *
 * Consensus is dropped if biquote changes the scale of a series: 165 against
 * 65,000 would be a confident and wrong verdict.
 */
export function releaseNumbers(
  event: MarketEvent,
  row: ReleaseRow | null,
  entry: ConsensusEntry | null,
  archived: number | null = null,
): ReleaseNumbers | null {
  if (!row && !entry && archived === null) return null;
  const typed = typedFormat(event);
  const sameScale = !row
    || (row.multiplier === typed.multiplier && (row.unit === 'percent') === (typed.unit === 'percent'));
  const consensus = sameScale ? entry?.consensus : undefined;
  const known = sameScale ? entry?.actual?.value ?? archived : null;
  return {
    unit: row?.unit ?? typed.unit,
    multiplier: row?.multiplier ?? typed.multiplier,
    digits: row?.digits ?? typed.digits,
    actual: row?.actual ?? known,
    forecast: consensus?.value ?? null,
    previous: row?.previous ?? null,
    revisedPrevious: row?.revisedPrevious ?? null,
    hasBiquote: row !== null,
  };
}

/** How the consensus file and the archive write this kind. */
function typedFormat(event: MarketEvent): ReleaseFormat {
  const { unit, digits } = CONSENSUS_FORMAT[event.kind];
  return unit === 'K'
    ? { unit: 'none', multiplier: 'thousands', digits }
    : { unit: 'percent', multiplier: 'none', digits };
}

const typedNumbers = (event: MarketEvent): ReleaseNumbers => ({
  ...typedFormat(event), actual: null, forecast: null, previous: null, revisedPrevious: null, hasBiquote: false,
});

type FetchRows = (utcDay: string) => Promise<ReleaseRow[]>;
type ReadDurable = (
  utcDay: string,
  maxAgeSeconds: number,
  refresh: () => Promise<DaySnapshot>,
) => Promise<DaySnapshot>;

const readNextDataCache: ReadDurable = (utcDay, maxAgeSeconds, refresh) =>
  unstable_cache(refresh, ['market-event-release-figures-v3', utcDay], { revalidate: maxAgeSeconds })();

/** Runs at most `size` at once, first come first served. */
function limited<Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>, size: number) {
  let free = size;
  const waiting: (() => void)[] = [];
  return async (...args: Args): Promise<Result> => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => { waiting.push(resolve); });
    try {
      return await run(...args);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

export function createReleaseFigureLoader({
  fetchRows = fetchReleaseRows,
  readDurable = readNextDataCache,
  clock = Date.now,
  consensus = CONSENSUS_ENTRIES,
  archive = RELEASE_ARCHIVE,
}: {
  fetchRows?: FetchRows;
  readDurable?: ReadDurable;
  clock?: () => number;
  consensus?: readonly ConsensusEntry[];
  archive?: ReleaseArchive;
} = {}) {
  const fetchLimited = limited(fetchRows, PARALLEL_FETCHES);
  // Keyed by days that exist in the shipped calendar, so all three are bounded by it.
  const held = new Map<string, DaySnapshot>();
  const retryAt = new Map<string, number>();
  const inflight = new Map<string, Promise<DaySnapshot | null>>();
  const reported = new Set<string>();

  /** The schedule's date and biquote's number win, but one side is wrong and somebody should look. Said once. */
  function reportMismatches(events: readonly MarketEvent[], rows: readonly ReleaseRow[]) {
    for (const event of events) {
      const scheduledDay = utcDayOf(event.at);
      const row = findReleaseRow(event, rows);
      if (!row) continue;
      if (row.utcDay !== scheduledDay && !reported.has(`date ${event.id}`)) {
        reported.add(`date ${event.id}`);
        console.warn('[market-events] release date differs from biquote', {
          eventId: event.id, scheduledDay, biquoteDay: row.utcDay,
        });
      }
      const typed = findConsensusEntry(event, consensus)?.actual;
      if (!typed || row.actual === null || reported.has(`actual ${event.id}`)) continue;
      const [typedActual, biquoteActual] = [typed.value, row.actual].map((value) => formatReleaseValue(value, row));
      if (typedActual === biquoteActual) continue;
      reported.add(`actual ${event.id}`);
      console.warn('[market-events] typed actual differs from biquote', {
        eventId: event.id, typedActual, biquoteActual,
      });
    }
  }

  async function refreshDay(utcDay: string, events: readonly MarketEvent[]): Promise<DaySnapshot | null> {
    const fetchSnapshot = async () => ({ rows: await fetchLimited(utcDay), fetchedAt: clock() });
    let best = held.get(utcDay) ?? null;
    try {
      // On a miss this performs the fetch itself, so a failure here has already
      // cost one timeout and is not worth a second.
      const durable = await readDurable(utcDay, durableMaxAgeSeconds(clock(), events), fetchSnapshot);
      if (!best || durable.fetchedAt > best.fetchedAt) best = durable;
      if (snapshotExpiry(best, events) <= clock()) best = await fetchSnapshot();
    } catch (error) {
      retryAt.set(utcDay, clock() + ERROR_MS);
      recordOpsEvent({ service: 'web', stage: 'release-figures', status: best ? 'slow' : 'failed', code: 'figures_unavailable' });
      console.warn('[market-events] release figures unavailable', {
        utcDay,
        reason: error instanceof Error ? error.name : 'unknown',
        servingLastKnown: best !== null,
      });
    }
    if (best) {
      held.set(utcDay, best);
      reportMismatches(events, best.rows);
    }
    return best;
  }

  async function loadDay(utcDay: string, events: readonly MarketEvent[]): Promise<DaySnapshot | null> {
    const current = held.get(utcDay) ?? null;
    if (current && snapshotExpiry(current, events) > clock()) return current;
    if ((retryAt.get(utcDay) ?? 0) > clock()) return current;
    const running = inflight.get(utcDay);
    if (running) return running;
    const request = refreshDay(utcDay, events).finally(() => inflight.delete(utcDay));
    inflight.set(utcDay, request);
    return request;
  }

  /** Every release of that UTC day, so the shared entry gets one expiry whichever Thai day asked for it. */
  const loadDayOf = (event: MarketEvent, calendar: readonly MarketEvent[]) => {
    const day = utcDayOf(event.at);
    return loadDay(day, calendar.filter((item) => RELEASE_SERIES[item.kind] && utcDayOf(item.at) === day));
  };

  /** What an already published release said. The feed is asked only when no file knows. */
  async function publishedValue(event: MarketEvent, calendar: readonly MarketEvent[]): Promise<number | null> {
    const known = archive.published[event.id] ?? findConsensusEntry(event, consensus)?.actual?.value;
    if (known !== undefined) return known;
    const snapshot = await loadDayOf(event, calendar);
    const row = snapshot && findReleaseRow(event, snapshot.rows);
    return releaseNumbers(event, row, null)?.actual ?? null;
  }

  /**
   * The periods before this one, newest first: the archive, then whatever has
   * come out since it was written.
   */
  async function earlierPeriods(event: MarketEvent, calendar: readonly MarketEvent[], now: number) {
    const own = periodKeyOf(event);
    if (own === null) return [];
    const values = new Map((archive.history[event.kind] ?? []).map(({ period, value }) => [period, value]));
    const archivedTo = [...values.keys()].pop() ?? '';
    const newer = calendar.filter((item) => item.kind === event.kind && item.at < event.at
      && Date.parse(item.at) <= now && (periodKeyOf(item) ?? '') > archivedTo).slice(-HISTORY_ROWS);
    const found = await Promise.all(newer.map((item) => publishedValue(item, calendar)));
    newer.forEach((item, index) => {
      const value = found[index];
      if (value !== null) values.set(periodKeyOf(item)!, value);
    });
    return [...values].filter(([period]) => period < own)
      .sort(([left], [right]) => (left < right ? 1 : -1))
      .slice(0, HISTORY_ROWS);
  }

  /** The release just before this one, once it is out. For when the feed left "previous" empty. */
  async function previousValue(event: MarketEvent, calendar: readonly MarketEvent[], now: number) {
    const before = calendar.filter((item) => item.kind === event.kind && item.at < event.at).pop();
    return before && Date.parse(before.at) <= now ? publishedValue(before, calendar) : null;
  }

  /** Figures by calendar event id. Never rejects. */
  return async function loadReleaseFigures(
    eventIds: readonly string[],
    calendar: readonly MarketEvent[] = MARKET_EVENTS,
  ): Promise<Record<string, ReleaseView>> {
    const events = calendar.filter((event) => eventIds.includes(event.id) && RELEASE_SERIES[event.kind]);
    const views = await Promise.all(events.map(async (event) => {
      // Neighbouring days overlap, so each release reads only its own day's answer.
      const [snapshot, earlier] = await Promise.all([
        loadDayOf(event, calendar), earlierPeriods(event, calendar, clock()),
      ]);
      const row = snapshot && findReleaseRow(event, snapshot.rows);
      let numbers = releaseNumbers(
        event, row, findConsensusEntry(event, consensus), archive.published[event.id] ?? null);
      if ((numbers?.previous ?? null) === null && (numbers?.revisedPrevious ?? null) === null) {
        const previous = await previousValue(event, calendar, clock());
        if (previous !== null) {
          // An empty row carries the kind's own format.
          numbers = { ...(numbers ?? typedNumbers(event)), previous };
        }
      }
      const now = new Date(clock());
      const view = toReleaseFigure(event, numbers, now);
      if (!view) return null;
      const outlook = buildReleaseOutlook(event, numbers, now, snapshot !== null);
      const history = earlier.map(([period, value]) => ({
        periodTh: periodKeyLabelTh(event.kind, period),
        valueLabel: formatReleaseValue(value, typedFormat(event)),
      }));
      return [event.id, { ...view, outlook, history }] as const;
    }));
    return Object.fromEntries(views.filter((view) => view !== null));
  };
}

export const loadReleaseFigures = createReleaseFigureLoader();
