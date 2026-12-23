import { describe, expect, it } from 'vitest';
import {
  orderedOverviewSections,
  OVERVIEW_ORDER_HOME,
  STRANDED_SECTION_KEYS,
  type OverviewSectionKey,
  type OverviewSectionPresence,
} from './section-order';

const KEYS: readonly OverviewSectionKey[] = [
  'marketToday', 'marketStatus', 'portfolio', 'watchlist', 'whatChanged',
  'marketEvents', 'events', 'upcoming', 'news',
];

/** All 2^9 on/off combinations of the nine keys. */
function everySubset(): OverviewSectionPresence[] {
  const subsets: OverviewSectionPresence[] = [];
  for (let mask = 0; mask < (1 << KEYS.length); mask += 1) {
    const present = {} as Record<OverviewSectionKey, boolean>;
    KEYS.forEach((key, index) => { present[key] = Boolean(mask & (1 << index)); });
    subsets.push(present);
  }
  return subsets;
}

const SUBSETS = everySubset();
const ALL = Object.fromEntries(KEYS.map((key) => [key, true])) as OverviewSectionPresence;

function isSubsequenceOf(list: readonly OverviewSectionKey[], full: readonly OverviewSectionKey[]): boolean {
  let cursor = 0;
  for (const key of full) if (list[cursor] === key) cursor += 1;
  return cursor === list.length;
}

describe('the Home reading order', () => {
  it('reads: portfolio, watchlist, market, what is coming, news', () => {
    expect([...OVERVIEW_ORDER_HOME]).toEqual([
      'portfolio', 'watchlist', 'marketToday', 'marketEvents', 'upcoming', 'news',
    ]);
  });

  it('puts the reader\'s own money first', () => {
    expect(OVERVIEW_ORDER_HOME[0]).toBe('portfolio');
  });

  it('lists no section twice, and names only keys that exist', () => {
    expect(new Set(OVERVIEW_ORDER_HOME).size).toBe(OVERVIEW_ORDER_HOME.length);
    for (const key of OVERVIEW_ORDER_HOME) expect(KEYS).toContain(key);
  });

  it('drops what the redesign removed from Home', () => {
    expect(OVERVIEW_ORDER_HOME).not.toContain('whatChanged');
    expect(OVERVIEW_ORDER_HOME).not.toContain('marketStatus');
    for (const key of STRANDED_SECTION_KEYS) expect(OVERVIEW_ORDER_HOME).not.toContain(key);
  });

  it('keeps every subset in Home order, with no gap for an absent section', () => {
    expect(SUBSETS).toHaveLength(512);
    for (const present of SUBSETS) {
      const ordered = orderedOverviewSections(present);
      expect(isSubsequenceOf(ordered, OVERVIEW_ORDER_HOME)).toBe(true);
      for (const key of ordered) expect(present[key]).toBe(true);
      for (const key of OVERVIEW_ORDER_HOME) {
        if (present[key]) expect(ordered).toContain(key);
      }
    }
  });

  it('renders the whole list when everything is present, and nothing when nothing is', () => {
    expect(orderedOverviewSections(ALL)).toEqual([...OVERVIEW_ORDER_HOME]);
    const none = Object.fromEntries(KEYS.map((key) => [key, false])) as OverviewSectionPresence;
    expect(orderedOverviewSections(none)).toEqual([]);
  });

  it('is a pure function of its inputs', () => {
    expect(orderedOverviewSections(ALL)).toEqual(orderedOverviewSections(ALL));
  });
});
