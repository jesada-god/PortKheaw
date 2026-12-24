import { describe, expect, it } from 'vitest';
import consensusFile from '@/src/data/market-event-consensus.json';
import { MARKET_EVENTS } from './calendar';
import {
  CONSENSUS_ENTRIES,
  consensusGaps,
  consensusProblems,
  findConsensusEntry,
  periodOf,
  type ConsensusEntry,
} from './consensus';

const GOOD: ConsensusEntry = {
  kind: 'JOBLESS_CLAIMS',
  releaseDate: '2026-12-31',
  period: 'week ending Dec 26, 2026',
  consensus: { value: 190, unit: 'K', source: 'Reuters', url: 'https://example.com/story', publishedOn: '2026-12-31' },
};
const problems = (...entries: unknown[]) => consensusProblems({ schemaVersion: 1, entries }, MARKET_EVENTS);
const withConsensus = (over: object) => ({ ...GOOD, consensus: { ...GOOD.consensus, ...over } });

/* If this is red, the list it prints says which entry to fix and how. */
it('the shipped consensus file has nothing wrong with it', () => {
  expect(consensusProblems(consensusFile, MARKET_EVENTS)).toEqual([]);
  expect(CONSENSUS_ENTRIES).toHaveLength(consensusFile.entries.length);
});

describe('what is caught in the file', () => {
  it('passes a good entry', () => {
    expect(problems(GOOD)).toEqual([]);
  });

  it.each([
    ['a date that is not in the calendar', { ...GOOD, releaseDate: '2026-12-30' }, 'ไม่มีรายการนี้ในปฏิทิน'],
    ['a kind that is not out that day', { ...GOOD, kind: 'NFP' }, 'ไม่มีรายการนี้ในปฏิทิน'],
    ['another period', { ...GOOD, period: 'week ending Dec 19, 2026' }, 'week ending Dec 26, 2026'],
    ['the wrong unit', withConsensus({ unit: '%' }), 'ต้องใช้หน่วย K'],
    ['a full count typed as thousands', withConsensus({ value: 190_000 }), 'มากเกินไป'],
    ['too many decimals', withConsensus({ value: 190.5 }), 'ทศนิยม'],
    ['a later story', withConsensus({ publishedOn: '2027-01-05' }), 'หลังวันประกาศ'],
    ['an actual from before the release',
      { ...GOOD, actual: { ...GOOD.consensus, publishedOn: '2026-12-30' } }, 'ก่อนวันประกาศ'],
    ['neither number', { ...GOOD, consensus: undefined }, 'ไม่มีทั้ง'],
    ['no link', withConsensus({ url: undefined }), 'consensus.url'],
    ['a link that is not https', withConsensus({ url: 'reuters.com/story' }), 'consensus.url'],
    ['no source', withConsensus({ source: ' ' }), 'consensus.source'],
    ['a date that does not exist', withConsensus({ publishedOn: '2026-02-30' }), 'consensus.publishedOn'],
    ['a number typed as text', withConsensus({ value: '190' }), 'consensus.value'],
    ['a misspelt field', { ...GOOD, consenus: GOOD.consensus }, 'consenus'],
  ])('%s', (_name, entry, expected) => {
    expect(problems(entry).join('\n')).toContain(expected);
  });

  it('a release entered twice', () => {
    expect(problems(GOOD, GOOD)).toEqual(['JOBLESS_CLAIMS 2026-12-31: มีซ้ำ']);
  });
});

describe('what still has to be typed in', () => {
  const now = new Date('2026-12-18T00:00:00.000Z');
  const ids = (events: readonly { id: string }[]) => events.map((event) => event.id);

  it('lists the next fourteen days without consensus, and past releases without a number', () => {
    const gaps = consensusGaps(now, MARKET_EVENTS, (event) => event.id !== 'cpi-2026-12-10', []);
    expect(ids(gaps.withoutConsensus).sort()).toEqual([
      'gdp-2026-12-23', 'jobless-claims-2026-12-23', 'jobless-claims-2026-12-31', 'pce-2026-12-23',
    ]);
    expect(ids(gaps.withoutActual)).toEqual(['cpi-2026-12-10']);
  });

  it('drops what has been filled in', () => {
    expect(ids(consensusGaps(now, MARKET_EVENTS, () => true, [GOOD]).withoutConsensus))
      .not.toContain('jobless-claims-2026-12-31');
    const later = new Date('2027-01-02T00:00:00.000Z');
    const actual = { ...GOOD, actual: GOOD.consensus };
    expect(ids(consensusGaps(later, MARKET_EVENTS, () => false, [actual]).withoutActual))
      .not.toContain('jobless-claims-2026-12-31');
  });
});

it('names the period of every release the way the file must', () => {
  const named = (id: string) => periodOf(MARKET_EVENTS.find((event) => event.id === id)!);
  expect(named('jobless-claims-2026-12-23')).toBe('week ending Dec 19, 2026');
  expect(named('jobless-claims-2026-11-25')).toBe('week ending Nov 21, 2026');
  expect(named('gdp-2026-12-23')).toBe('Q3 2026 third');
  const fomc = MARKET_EVENTS.find((event) => event.id === 'fomc-2026-12-09')!;
  expect(findConsensusEntry(fomc, [{ ...GOOD, kind: 'FOMC', releaseDate: '2026-12-09' }])).not.toBeNull();
});
