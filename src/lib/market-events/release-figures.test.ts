import { describe, expect, it, vi } from 'vitest';
import { MARKET_EVENTS } from './calendar';
import { findReleaseRow, formatReleaseValue, toReleaseFigure, type ReleaseRow } from './release-figures';
import { fetchReleaseRows } from './release-figures-provider';
import {
  createReleaseFigureLoader,
  durableMaxAgeSeconds,
  snapshotExpiry,
  type DaySnapshot,
} from './release-figures-service';
import { bangkokDayKey, bangkokTimeLabel } from './time';

const eventOf = (id: string) => {
  const found = MARKET_EVENTS.find((event) => event.id === id);
  if (!found) throw new Error(`no ${id} in the calendar`);
  return found;
};
const PCE = eventOf('pce-2026-12-23');
const GDP = eventOf('gdp-2026-12-23');
const PPI = eventOf('ppi-2026-12-15');
const CLAIMS = eventOf('jobless-claims-2026-12-24');

const row = (over: Partial<ReleaseRow> = {}): ReleaseRow => ({
  eventId: 'a:840030001', utcDay: '2026-12-15', unit: 'percent', multiplier: 'none', digits: 1,
  actual: null, forecast: null, previous: null, revisedPrevious: null, ...over,
});
/** The two rows biquote served for 2026-12-23, both at 13:30Z. */
const PCE_ROW = row({ eventId: 'a:840010002', utcDay: '2026-12-23', actual: 3.4, forecast: 3.2, previous: 3.3 });
const GDP_ROW = row({ eventId: 'a:840010007', utcDay: '2026-12-23', actual: 4.3, forecast: 4.3, previous: 4.3 });
const AFTER = '2026-12-31T00:00:00.000Z';

describe('null and zero', () => {
  it('prints a real zero as 0, compares it, and does not call it missing', () => {
    const view = toReleaseFigure(PPI, row({ actual: 0, forecast: 0.4, previous: 0 }), AFTER);
    expect(view).toMatchObject({
      actualLabel: '0.0%', previousLabel: '0.0%', comparisonTh: 'ต่ำกว่าคาด', actualPending: false,
    });
  });

  it('prints a dash for null after the release and รอประกาศ before it', () => {
    expect(toReleaseFigure(PPI, row(), AFTER)).toMatchObject({
      actualLabel: '—', forecastLabel: '—', previousLabel: '—', comparisonTh: null,
    });
    expect(toReleaseFigure(PPI, row({ forecast: 0.4 }), '2026-12-15T13:29:59.000Z')).toMatchObject({
      actualLabel: 'รอประกาศ', actualPending: true, forecastLabel: '0.4%', comparisonTh: null,
    });
    expect(toReleaseFigure(PPI, row(), '2026-12-15T13:30:00.000Z')?.actualLabel).toBe('—');
  });
});

describe('units', () => {
  const thousands = { unit: 'job', multiplier: 'thousands', digits: 0 };
  it.each([
    [165, thousands, '165K'],
    [152_000, thousands, '152K'],
    [-6, thousands, '−6K'],
    [0, thousands, '0K'],
    [6_648, thousands, '6,648K'],
    [1.71, { unit: 'none', multiplier: 'millions', digits: 3 }, '1.710M'],
    [4.25, { unit: 'percent', multiplier: 'none', digits: 2 }, '4.25%'],
    [3, { unit: 'percent', multiplier: 'none', digits: 1 }, '3.0%'],
    [-0.1, { unit: 'percent', multiplier: 'none', digits: 1 }, '−0.1%'],
  ])('prints %s as %s → %s', (value, format, expected) => {
    expect(formatReleaseValue(value, format)).toBe(expected);
  });
});

describe('the comparison and the revision', () => {
  it('names above, below and in line', () => {
    const word = (actual: number) =>
      toReleaseFigure(PPI, row({ actual, forecast: 0.4 }), AFTER)?.comparisonTh;
    expect([word(0.5), word(0.3), word(0.4)]).toEqual(['สูงกว่าคาด', 'ต่ำกว่าคาด', 'ตามคาด']);
  });

  it('prefers the revised previous, including a revision to zero', () => {
    expect(toReleaseFigure(PPI, row({ previous: 0.3, revisedPrevious: 0.1 }), AFTER))
      .toMatchObject({ previousLabel: '0.1%', previousRevised: true });
    expect(toReleaseFigure(PPI, row({ previous: 0.3, revisedPrevious: 0 }), AFTER))
      .toMatchObject({ previousLabel: '0.0%', previousRevised: true });
    expect(toReleaseFigure(PPI, row({ previous: 0.3 }), AFTER))
      .toMatchObject({ previousLabel: '0.3%', previousRevised: false });
  });
});

describe('matching', () => {
  it('keeps PCE and GDP apart when they publish at the same instant', () => {
    expect(PCE.at).toBe(GDP.at);
    for (const rows of [[PCE_ROW, GDP_ROW], [GDP_ROW, PCE_ROW]]) {
      expect(findReleaseRow(PCE, rows)).toBe(PCE_ROW);
      expect(findReleaseRow(GDP, rows)).toBe(GDP_ROW);
    }
  });

  it('refuses the right series on the wrong day', () => {
    expect(findReleaseRow(PCE, [{ ...PCE_ROW, utcDay: '2026-11-25' }])).toBeNull();
  });

  it('matches on the UTC day while the page files the release under the Thai one', async () => {
    const fomc = eventOf('fomc-2026-12-09');
    expect(bangkokDayKey(fomc.at)).toBe('2026-12-10');
    expect(bangkokTimeLabel(fomc.at)).toBe('02:00');
    expect(bangkokTimeLabel(PCE.at)).toBe('20:30');
    const fetchRows = vi.fn(async (utcDay: string) =>
      [row({ eventId: 'a:840050014', utcDay, digits: 2, actual: 4.25 })]);
    const load = createReleaseFigureLoader({
      fetchRows, readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(AFTER),
    });
    const figures = await load(['fomc-2026-12-09', 'cpi-2026-12-10']);
    expect(fetchRows.mock.calls.map(([day]) => day).sort()).toEqual(['2026-12-09', '2026-12-10']);
    expect(figures['fomc-2026-12-09'].actualLabel).toBe('4.25%');
    expect(figures['cpi-2026-12-10'].hasSource).toBe(false);
  });
});

describe('the provider', () => {
  const raw = {
    eventId: 'a:840010002', time: '2026-12-23T13:30:00Z', name: 'Core PCE Price Index y/y',
    unit: 'percent', multiplier: 'none', digits: 1,
    actual: 3.4, forecast: 3.2, previous: 3.3, revisedPrevious: null, sourceUrl: 'https://bea.gov',
  };
  const answering = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('asks for one day and keeps only the fields and series the page prints', async () => {
    const fetchImpl = answering([raw, { eventId: 'a:1', name: 'something else' }]);
    expect(await fetchReleaseRows('2026-12-23', fetchImpl)).toEqual([PCE_ROW]);
    expect(vi.mocked(fetchImpl).mock.calls[0][0])
      .toBe('https://biquote.io/api/calendar?from=2026-12-23&to=2026-12-24&countries=US');
  });

  it.each([
    ['an error status', { error: 'down' }, 503],
    ['a body that is not a list', { events: [] }, 200],
    ['an empty day', [], 200],
    ['a number sent as text', [{ ...raw, actual: '3.4' }], 200],
    ['a missing field', [{ ...raw, forecast: undefined }], 200],
  ])('rejects %s', async (_name, body, status) => {
    await expect(fetchReleaseRows('2026-12-23', answering(body, status))).rejects.toThrow();
  });
});

describe('how long an answer is kept', () => {
  const release = Date.parse(CLAIMS.at);
  const minute = 60_000;
  const hour = 60 * minute;
  const empty = (fetchedAt: number): DaySnapshot => ({ fetchedAt, rows: [] });
  const published = (fetchedAt: number): DaySnapshot => ({
    fetchedAt, rows: [row({ eventId: 'a:840140001', utcDay: '2026-12-24', actual: 181 })],
  });

  it('is six hours normally, and never past the release itself', () => {
    expect(snapshotExpiry(empty(release - 10 * hour), [CLAIMS])).toBe(release - 4 * hour);
    expect(snapshotExpiry(empty(release - hour), [CLAIMS])).toBe(release);
  });

  it('is a minute from the release until the number arrives or thirty minutes pass', () => {
    expect(snapshotExpiry(empty(release), [CLAIMS])).toBe(release + minute);
    expect(snapshotExpiry(empty(release + 29 * minute), [CLAIMS])).toBe(release + 30 * minute);
    expect(snapshotExpiry(empty(release + 30 * minute), [CLAIMS])).toBe(release + 30 * minute + 6 * hour);
    expect(snapshotExpiry(published(release + minute), [CLAIMS])).toBe(release + minute + 6 * hour);
  });

  it('hands Next an age limit that excludes anything fetched before the release', () => {
    expect(durableMaxAgeSeconds(release - hour, [CLAIMS])).toBe(6 * 3600);
    expect(durableMaxAgeSeconds(release + minute, [CLAIMS])).toBe(60);
    expect(durableMaxAgeSeconds(release + hour, [CLAIMS])).toBe(3600);
    expect(durableMaxAgeSeconds(release + 48 * hour, [CLAIMS])).toBe(6 * 3600);
  });
});

describe('when biquote is down', () => {
  const down = async (): Promise<ReleaseRow[]> => { throw new Error('down'); };

  it('still answers, with placeholders, and does not retry on every view', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchRows = vi.fn(down);
    const load = createReleaseFigureLoader({
      fetchRows, readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(AFTER),
    });
    const figures = await load([PCE.id]);
    await load([PCE.id]);
    expect(figures[PCE.id]).toMatchObject({ actualLabel: '—', hasSource: false });
    expect(fetchRows).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it.each(['this instance', 'the durable cache'])('serves the last value held by %s', async (where) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let now = Date.parse(AFTER);
    const known: DaySnapshot = { fetchedAt: now, rows: [PCE_ROW] };
    let durable: DaySnapshot | null = known;
    const load = createReleaseFigureLoader({
      fetchRows: down,
      readDurable: (_day, _age, refresh) => (durable ? Promise.resolve(durable) : refresh()),
      clock: () => now,
    });
    if (where === 'this instance') {
      await load([PCE.id]);
      durable = null;
    }
    now += 7 * 60 * 60_000;
    expect((await load([PCE.id]))[PCE.id].actualLabel).toBe('3.4%');
    warn.mockRestore();
  });

  it('refetches a durable entry that predates the release instead of showing it', async () => {
    const release = Date.parse(CLAIMS.at);
    const claims = (actual: number | null) =>
      row({ eventId: 'a:840140001', utcDay: '2026-12-24', unit: 'none', multiplier: 'thousands', digits: 0, actual });
    const load = createReleaseFigureLoader({
      fetchRows: async () => [claims(190)],
      readDurable: async () => ({ fetchedAt: release - 60_000, rows: [claims(null)] }),
      clock: () => release + 60_000,
    });
    expect((await load([CLAIMS.id]))[CLAIMS.id].actualLabel).toBe('190K');
  });
});
