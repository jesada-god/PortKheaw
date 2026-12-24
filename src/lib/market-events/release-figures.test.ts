import { describe, expect, it, vi } from 'vitest';
import { MARKET_EVENTS } from './calendar';
import type { ConsensusEntry } from './consensus';
import { findReleaseRow, formatReleaseValue, toReleaseFigure, type ReleaseNumbers, type ReleaseRow } from './release-figures';
import { fetchReleaseRows } from './release-figures-provider';
import {
  createReleaseFigureLoader,
  durableMaxAgeSeconds,
  snapshotExpiry,
  type DaySnapshot,
} from './release-figures-service';
import { periodKeyOf } from './release-period';
import type { ReleaseArchive } from './release-history';
import { bangkokDayKey, bangkokTimeLabel } from './time';

const eventOf = (id: string) => {
  const found = MARKET_EVENTS.find((event) => event.id === id);
  if (!found) throw new Error(`no ${id} in the calendar`);
  return found;
};
const PCE = eventOf('pce-2026-12-23');
const GDP = eventOf('gdp-2026-12-23');
const PPI = eventOf('ppi-2026-12-15');
const CLAIMS = eventOf('jobless-claims-2026-12-23');

const row = (over: Partial<ReleaseRow & ReleaseNumbers> = {}): ReleaseRow & ReleaseNumbers => ({
  eventId: 'a:840030001', utcDay: '2026-12-15', period: null, unit: 'percent', multiplier: 'none', digits: 1,
  actual: null, forecast: null, previous: null, revisedPrevious: null,
  hasBiquote: true, ...over,
});
/** The two rows biquote served for 2026-12-23, both at 13:30Z. */
const PCE_ROW = row({ eventId: 'a:840010002', utcDay: '2026-12-23', actual: 3.4, forecast: 3.2, previous: 3.3 });
const GDP_ROW = row({ eventId: 'a:840010007', utcDay: '2026-12-23', actual: 4.3, forecast: 4.3, previous: 4.3 });
const AFTER = '2026-12-31T00:00:00.000Z';
/** Knows the releases before December, and nothing about December itself. */
const ARCHIVE: ReleaseArchive = {
  published: { 'fomc-2026-10-28': 4, 'cpi-2026-11-10': 3.5, 'pce-2026-11-25': 3.3 },
  history: {
    FOMC: [{ period: '2026-10-28', value: 4 }],
    CPI: [{ period: '2026-10', value: 3.5 }],
    PCE: [{ period: '2026-09', value: 3.2 }, { period: '2026-10', value: 3.3 }],
  },
};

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

  /* biquote's own rows for claims, as served on 2026-12-24. */
  const claimsRow = (utcDay: string, period: string | null, actual: number | null = null) =>
    row({ eventId: 'a:840140001', utcDay, period, unit: 'none', multiplier: 'thousands', digits: 0, actual });

  it('finds the claims of 23 December under the 24th, by the week they cover', () => {
    const moved = claimsRow('2026-12-24', '2026-12-19');
    expect(findReleaseRow(CLAIMS, [moved])).toBe(moved);
    expect(findReleaseRow(CLAIMS, [claimsRow('2026-12-23', '2026-12-12', 181), moved])).toBe(moved);
    expect(findReleaseRow(CLAIMS, [claimsRow('2026-12-23', '2026-12-12', 181)])).toBeNull();
    expect(findReleaseRow(CLAIMS, [claimsRow('2026-12-17', '2026-12-12', 181)])).toBeNull();
    expect(findReleaseRow(CLAIMS, [claimsRow('2026-12-31', '2026-12-26')])).toBeNull();
    // Without a period there is nothing to check a shifted date against.
    expect(findReleaseRow(CLAIMS, [claimsRow('2026-12-24', null)])).toBeNull();
  });

  it.each([
    ['jobless-claims-2026-11-25', '2026-11-25', '2026-11-21'],
    ['jobless-claims-2026-12-17', '2026-12-17', '2026-12-12'],
    ['jobless-claims-2026-12-31', '2026-12-31', '2026-12-26'],
  ])('knows the week behind %s', (id, utcDay, period) => {
    const found = claimsRow(utcDay, period);
    expect(findReleaseRow(eventOf(id), [found])).toBe(found);
  });

  it('warns once when biquote files a release under another day, and says nothing otherwise', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const load = createReleaseFigureLoader({
      fetchRows: async () => [PCE_ROW, GDP_ROW, claimsRow('2026-12-24', '2026-12-19')],
      readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(AFTER),
    });
    const figures = await load([PCE.id, GDP.id, CLAIMS.id]);
    await load([CLAIMS.id]);
    expect(figures[CLAIMS.id].hasSource).toBe(true);
    expect(warn.mock.calls).toEqual([['[market-events] release date differs from biquote', {
      eventId: CLAIMS.id, scheduledDay: '2026-12-23', biquoteDay: '2026-12-24',
    }]]);
    warn.mockRestore();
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
      fetchRows, readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(AFTER), archive: ARCHIVE,
    });
    const figures = await load(['fomc-2026-12-09', 'cpi-2026-12-10']);
    expect(fetchRows.mock.calls.map(([day]) => day).sort()).toEqual(['2026-12-09', '2026-12-10']);
    expect(figures['fomc-2026-12-09'].actualLabel).toBe('4.25%');
    expect(figures['cpi-2026-12-10'].hasSource).toBe(false);
  });
});

/*
 * Read off the agencies' schedules on 2026-12-24: DOL's list of releases that
 * are not on a Thursday, and OMB's 2026 schedule for the monthly ones.
 */
it('keeps the official dates around the holidays', () => {
  const daysOf = (kind: string) => MARKET_EVENTS
    .filter((event) => event.kind === kind && event.at >= '2026-11-20' && event.at < '2027')
    .map((event) => event.at.slice(0, 10));
  expect(daysOf('JOBLESS_CLAIMS'))
    .toEqual(['2026-11-25', '2026-12-03', '2026-12-10', '2026-12-17', '2026-12-23', '2026-12-31']);
  expect(daysOf('PCE')).toEqual(['2026-11-25', '2026-12-23']);
  expect(daysOf('GDP')).toEqual(['2026-11-25', '2026-12-23']);
  expect(eventOf('gdp-2026-09-30')).toMatchObject({ at: '2026-09-30T12:30:00.000Z', referencePeriod: 'Q2 2026 third' });
  expect(daysOf('NFP')).toEqual(['2026-12-04']);
  expect(daysOf('CPI')).toEqual(['2026-12-10']);
  expect(daysOf('PPI')).toEqual(['2026-12-15']);
});

describe('the provider', () => {
  const raw = {
    eventId: 'a:840010002', time: '2026-12-23T13:30:00Z', period: '2026-11-01T00:00:00Z', name: 'Core PCE Price Index y/y',
    unit: 'percent', multiplier: 'none', digits: 1,
    actual: 3.4, forecast: 3.2, previous: 3.3, revisedPrevious: null, sourceUrl: 'https://bea.gov',
  };
  const answering = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('asks for the day and its neighbours and keeps only the fields and series the page prints', async () => {
    const fetchImpl = answering([raw, { eventId: 'a:1', name: 'something else' }]);
    expect(await fetchReleaseRows('2026-12-23', fetchImpl)).toEqual([{
      eventId: 'a:840010002', utcDay: '2026-12-23', period: '2026-11-01', unit: 'percent', multiplier: 'none', digits: 1,
      actual: 3.4, previous: 3.3, revisedPrevious: null,
    }]);
    expect(vi.mocked(fetchImpl).mock.calls[0][0])
      .toBe('https://biquote.io/api/calendar?from=2026-12-22&to=2026-12-25&countries=US');
  });

  it.each([
    ['an error status', { error: 'down' }, 503],
    ['a body that is not a list', { events: [] }, 200],
    ['an empty answer', [], 200],
    ['an answer cut off at the row cap', Array.from({ length: 200 }, () => raw), 200],
    ['a number sent as text', [{ ...raw, actual: '3.4' }], 200],
    ['a missing field', [{ ...raw, previous: undefined }], 200],
  ])('rejects %s', async (_name, body, status) => {
    await expect(fetchReleaseRows('2026-12-23', answering(body, status))).rejects.toThrow();
  });
});

describe('biquote and the consensus file put together', () => {
  const news = (value: number) => ({
    value, unit: 'K' as const, source: 'Reuters', url: 'https://example.com/a', publishedOn: '2026-12-23',
  });
  const entry = (over: Partial<ConsensusEntry>): ConsensusEntry => ({
    kind: 'JOBLESS_CLAIMS', releaseDate: '2026-12-23', period: 'week ending Dec 19, 2026', ...over,
  });
  const claims = (over: Partial<ReleaseRow & ReleaseNumbers> = {}) => row({
    eventId: 'a:840140001', utcDay: '2026-12-23', unit: 'none', multiplier: 'thousands', digits: 0, ...over,
  });
  const read = async (rows: ReleaseRow[] | null, entries: ConsensusEntry[]) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const load = createReleaseFigureLoader({
      fetchRows: async () => { if (!rows) throw new Error('down'); return rows; },
      readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(AFTER), consensus: entries,
    });
    const view = (await load([CLAIMS.id]))[CLAIMS.id];
    await load([CLAIMS.id]);
    const warnings = warn.mock.calls.map(([message]) => message);
    warn.mockRestore();
    return { view, warnings };
  };

  it('never uses the forecast biquote sends', async () => {
    const { view } = await read([claims({ actual: 181, forecast: 184, previous: 181 })], []);
    expect(view).toMatchObject({ actualLabel: '181K', forecastLabel: '—', comparisonTh: null });
    expect(view.outlook!.summary).toBeNull();
  });

  it('compares with consensus and sends no source to the browser', async () => {
    const { view, warnings } = await read([claims({ actual: 181, forecast: 184 })], [entry({ consensus: news(190) })]);
    expect(view).toMatchObject({ forecastLabel: '190K', comparisonTh: 'ต่ำกว่าคาด' });
    expect(JSON.stringify(view)).not.toMatch(/reuters|biquote|source"?:\s*"/i);
    expect(view.outlook!.summary).not.toBeNull();
    expect(warnings).toEqual([]);
  });

  it('fills in a missing actual, and hands over to biquote when it has one', async () => {
    const typed = [entry({ consensus: news(190), actual: news(181) })];
    expect((await read([claims()], typed)).view).toMatchObject({ actualLabel: '181K' });
    expect(await read([claims({ actual: 181 })], typed)).toMatchObject({ view: { actualLabel: '181K' }, warnings: [] });
    const differs = await read([claims({ actual: 183 })], typed);
    expect(differs.view).toMatchObject({ actualLabel: '183K' });
    expect(differs.warnings).toEqual(['[market-events] typed actual differs from biquote']);
  });

  it('works from the file alone when biquote is down', async () => {
    const { view } = await read(null, [entry({ consensus: news(190), actual: news(181) })]);
    expect(view).toMatchObject({ actualLabel: '181K', forecastLabel: '190K', hasSource: true });
  });

  it('drops consensus rather than compare two scales', async () => {
    const { view } = await read([claims({ actual: 181_000, multiplier: 'none' })], [entry({ consensus: news(190) })]);
    expect(view).toMatchObject({ actualLabel: '181,000', forecastLabel: '—', comparisonTh: null });
  });
});

describe('how long an answer is kept', () => {
  const release = Date.parse(CLAIMS.at);
  const minute = 60_000;
  const hour = 60 * minute;
  const empty = (fetchedAt: number): DaySnapshot => ({ fetchedAt, rows: [] });
  const published = (fetchedAt: number): DaySnapshot => ({
    fetchedAt, rows: [row({ eventId: 'a:840140001', utcDay: '2026-12-23', actual: 181 })],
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
    const load = createReleaseFigureLoader({ archive: ARCHIVE,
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
      row({ eventId: 'a:840140001', utcDay: '2026-12-23', unit: 'none', multiplier: 'thousands', digits: 0, actual });
    const load = createReleaseFigureLoader({
      fetchRows: async () => [claims(190)],
      readDurable: async () => ({ fetchedAt: release - 60_000, rows: [claims(null)] }),
      clock: () => release + 60_000,
    });
    expect((await load([CLAIMS.id]))[CLAIMS.id].actualLabel).toBe('190K');
  });
});

describe('old numbers', () => {
  const loader = (rows: ReleaseRow[], now: string, archive = ARCHIVE) => {
    const fetchRows = vi.fn(async (_utcDay: string) => rows);
    return { fetchRows, load: createReleaseFigureLoader({
      fetchRows, archive, consensus: [], readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse(now),
    }) };
  };

  it('uses the archive for a release the feed has forgotten, and never over the feed', async () => {
    const archive = { ...ARCHIVE, published: { ...ARCHIVE.published, [PCE.id]: 9.9 } };
    expect((await loader([], AFTER, archive).load([PCE.id]))[PCE.id].actualLabel).toBe('9.9%');
    expect((await loader([PCE_ROW], AFTER, archive).load([PCE.id]))[PCE.id].actualLabel).toBe('3.4%');
  });

  it('fills an empty previous from the release before, and lists earlier periods newest first', async () => {
    const { load, fetchRows } = loader([], '2026-12-20T00:00:00.000Z');
    const view = (await load([PCE.id]))[PCE.id];
    expect(view).toMatchObject({ actualLabel: 'รอประกาศ', previousLabel: '3.3%' });
    expect(view.history).toEqual([
      { periodTh: 'ต.ค. 2569', valueLabel: '3.3%' }, { periodTh: 'ก.ย. 2569', valueLabel: '3.2%' },
    ]);
    expect(fetchRows).toHaveBeenCalledTimes(1);
  });

  it('adds a period that came out after the archive was written', async () => {
    const next = eventOf('pce-2027-01-28');
    const { load } = loader([PCE_ROW], '2027-01-02T00:00:00.000Z');
    const view = (await load([next.id]))[next.id];
    expect(view.previousLabel).toBe('3.4%');
    expect(view.history?.[0]).toEqual({ periodTh: 'พ.ย. 2569', valueLabel: '3.4%' });
  });

  it('asks the feed for two days at a time, and a failure does not hold up the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let running = 0;
    let most = 0;
    const load = createReleaseFigureLoader({
      archive: ARCHIVE, readDurable: (_day, _age, refresh) => refresh(), clock: () => Date.parse('2026-12-01T00:00:00Z'),
      fetchRows: async (day) => {
        most = Math.max(most, running += 1);
        await new Promise((resolve) => { setTimeout(resolve, 1); });
        running -= 1;
        if (day === '2026-12-03') throw new Error('down');
        return [];
      },
    });
    const ids = MARKET_EVENTS.filter((event) => event.at.startsWith('2026-12')).map((event) => event.id);
    expect(Object.keys(await load(ids))).toHaveLength(ids.length);
    expect(most).toBe(2);
    warn.mockRestore();
  });

  it('knows the period of every release in the calendar', () => {
    for (const event of MARKET_EVENTS) expect(periodKeyOf(event), event.id).not.toBeNull();
  });
});
