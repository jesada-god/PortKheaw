import 'server-only';

import { unstable_cache } from 'next/cache';
import { MARKET_EVENTS } from './calendar';
import {
  findReleaseRow,
  RELEASE_SERIES,
  toReleaseFigure,
  utcDayOf,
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

type FetchRows = (utcDay: string) => Promise<ReleaseRow[]>;
type ReadDurable = (
  utcDay: string,
  maxAgeSeconds: number,
  refresh: () => Promise<DaySnapshot>,
) => Promise<DaySnapshot>;

const readNextDataCache: ReadDurable = (utcDay, maxAgeSeconds, refresh) =>
  unstable_cache(refresh, ['market-event-release-figures-v1', utcDay], { revalidate: maxAgeSeconds })();

export function createReleaseFigureLoader({
  fetchRows = fetchReleaseRows,
  readDurable = readNextDataCache,
  clock = Date.now,
}: { fetchRows?: FetchRows; readDurable?: ReadDurable; clock?: () => number } = {}) {
  // Keyed by days that exist in the shipped calendar, so all three are bounded by it.
  const held = new Map<string, DaySnapshot>();
  const retryAt = new Map<string, number>();
  const inflight = new Map<string, Promise<DaySnapshot | null>>();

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
    if (best) held.set(utcDay, best);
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
    const rows = snapshots.flatMap((snapshot) => snapshot?.rows ?? []);
    const answered = new Set(days.filter((_day, index) => snapshots[index] !== null));
    const now = new Date(clock());
    return Object.fromEntries(events.flatMap((event) => {
      const row = findReleaseRow(event, rows);
      const view = toReleaseFigure(event, row, now);
      if (!view) return [];
      const outlook = buildReleaseOutlook(event, row, now, answered.has(utcDayOf(event.at)));
      return [[event.id, { ...view, outlook }]];
    }));
  };
}

export const loadReleaseFigures = createReleaseFigureLoader();
