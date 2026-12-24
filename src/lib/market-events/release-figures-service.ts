import 'server-only';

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
 * biquote's number wins over a typed one, and biquote's forecast is never read.
 *
 * Consensus is dropped if biquote changes the scale of a series: 165 against
 * 65,000 would be a confident and wrong verdict.
 */
export function releaseNumbers(
  event: MarketEvent,
  row: ReleaseRow | null,
  entry: ConsensusEntry | null,
): ReleaseNumbers | null {
  if (!row && !entry) return null;
  const { unit, digits } = CONSENSUS_FORMAT[event.kind];
  const typed: ReleaseFormat = unit === 'K'
    ? { unit: 'none', multiplier: 'thousands', digits }
    : { unit: 'percent', multiplier: 'none', digits };
  const sameScale = !row
    || (row.multiplier === typed.multiplier && (row.unit === 'percent') === (typed.unit === 'percent'));
  const consensus = sameScale ? entry?.consensus : undefined;
  const actual = sameScale && (row?.actual ?? null) === null ? entry?.actual : undefined;
  return {
    unit: row?.unit ?? typed.unit,
    multiplier: row?.multiplier ?? typed.multiplier,
    digits: row?.digits ?? typed.digits,
    actual: row?.actual ?? actual?.value ?? null,
    actualSource: actual?.source ?? null,
    forecast: consensus?.value ?? null,
    forecastSource: consensus?.source ?? null,
    previous: row?.previous ?? null,
    revisedPrevious: row?.revisedPrevious ?? null,
    hasBiquote: row !== null,
  };
}

type FetchRows = (utcDay: string) => Promise<ReleaseRow[]>;
type ReadDurable = (
  utcDay: string,
  maxAgeSeconds: number,
  refresh: () => Promise<DaySnapshot>,
) => Promise<DaySnapshot>;

const readNextDataCache: ReadDurable = (utcDay, maxAgeSeconds, refresh) =>
  unstable_cache(refresh, ['market-event-release-figures-v3', utcDay], { revalidate: maxAgeSeconds })();

export function createReleaseFigureLoader({
  fetchRows = fetchReleaseRows,
  readDurable = readNextDataCache,
  clock = Date.now,
  consensus = CONSENSUS_ENTRIES,
}: {
  fetchRows?: FetchRows;
  readDurable?: ReadDurable;
  clock?: () => number;
  consensus?: readonly ConsensusEntry[];
} = {}) {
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
    const fetchSnapshot = async () => ({ rows: await fetchRows(utcDay), fetchedAt: clock() });
    let best = held.get(utcDay) ?? null;
    try {
      // On a miss this performs the fetch itself, so a failure here has already
      // cost one timeout and is not worth a second.
      const durable = await readDurable(utcDay, durableMaxAgeSeconds(clock(), events), fetchSnapshot);
      if (!best || durable.fetchedAt > best.fetchedAt) best = durable;
      if (snapshotExpiry(best, events) <= clock()) best = await fetchSnapshot();
    } catch (error) {
      retryAt.set(utcDay, clock() + ERROR_MS);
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

  /** Figures by calendar event id. Never rejects. */
  return async function loadReleaseFigures(
    eventIds: readonly string[],
    calendar: readonly MarketEvent[] = MARKET_EVENTS,
  ): Promise<Record<string, ReleaseView>> {
    const events = calendar.filter((event) => eventIds.includes(event.id) && RELEASE_SERIES[event.kind]);
    // One Thai day can hold two UTC days: an FOMC decision lands at 02:00 the next morning.
    const days = [...new Set(events.map((event) => utcDayOf(event.at)))];
    const snapshots = await Promise.all(days.map((day) =>
      // Every release of that UTC day, not just the selected ones, so the shared
      // entry gets one expiry whichever Thai day asked for it.
      loadDay(day, calendar.filter((event) => RELEASE_SERIES[event.kind] && utcDayOf(event.at) === day))));
    // Neighbouring days overlap, so each release reads only its own day's answer.
    const byDay = new Map(days.map((day, index) => [day, snapshots[index]]));
    const now = new Date(clock());
    return Object.fromEntries(events.flatMap((event) => {
      const snapshot = byDay.get(utcDayOf(event.at)) ?? null;
      const row = snapshot && findReleaseRow(event, snapshot.rows);
      const numbers = releaseNumbers(event, row, findConsensusEntry(event, consensus));
      const view = toReleaseFigure(event, numbers, now);
      if (!view) return [];
      const outlook = buildReleaseOutlook(event, numbers, now, snapshot !== null);
      return [[event.id, { ...view, outlook }]];
    }));
  };
}

export const loadReleaseFigures = createReleaseFigureLoader();
