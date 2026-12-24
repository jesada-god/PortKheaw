// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CARD_MUST_NOT_SAY,
  EVENT_FIGURE_MUST_NOT_SAY,
  EVENT_REACTION_MUST_NOT_SAY,
  NEVER_SAY,
} from '@/src/lib/presentation/banned-copy';
import { buildMarketEventsMonthView } from '@/src/lib/market-events/month-view';
import type { ReactionRow } from '@/src/lib/market-events/reactions';
import type { FigureRow } from '@/src/lib/market-events/figures';
import type { ReleaseView, SameTimeView } from '@/src/lib/market-events/release-outlook';
import { BLS_SERIES } from '@/src/lib/market-events/bls-series';
import type { ReleaseTiming } from '@/src/lib/market-events/release-timing';
import type { MarketEvent } from '@/src/lib/market-events/types';
import { MonthCalendar } from './MonthCalendar';

/**
 * THE CALENDAR, MOUNTED AND HYDRATED — not read as source text.
 *
 * The discipline `MarketEventsCard.test.tsx` sets out, and this page is more
 * exposed to it than the card is: every cell is a number, an optional name and
 * a variable number of marks, and "undefined" renders as convincingly as "12".
 * The link targets in particular cannot be checked by reading the component —
 * a template literal that produces `?m=undefined` is perfectly valid source.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function event(over: Partial<MarketEvent> & Pick<MarketEvent, 'id' | 'at'>): MarketEvent {
  return {
    kind: 'CPI',
    titleTh: 'เงินเฟ้อผู้บริโภค (CPI)',
    shortTh: 'CPI',
    importance: 'high',
    source: 'BLS',
    referencePeriod: 'พฤศจิกายน 2026',
    etDisplay: '8:30 a.m. ET',
    ...over,
  };
}

/*
 * October to December 2026, worked out on paper — the same fixture
 * `month-view.test.ts` reasons about:
 *
 *   2026-10-15T12:30Z  +7 = 2026-10-15 19:30
 *   2026-11-10T13:30Z  +7 = 2026-11-10 20:30
 *   2026-11-25T13:30Z  +7 = 2026-11-25 20:30
 *   2026-12-09T19:00Z  +7 = 2026-12-10 02:00   (NEXT Thai day)
 *   2026-12-10T13:30Z  +7 = 2026-12-10 20:30
 */
const EVENTS: MarketEvent[] = [
  event({ id: 'ppi-oct', at: '2026-10-15T12:30:00.000Z', kind: 'PPI', shortTh: 'PPI', importance: 'medium', titleTh: 'เงินเฟ้อผู้ผลิต (PPI)' }),
  event({ id: 'cpi-nov', at: '2026-11-10T13:30:00.000Z' }),
  event({
    id: 'claims-nov',
    at: '2026-11-25T13:30:00.000Z',
    kind: 'JOBLESS_CLAIMS',
    shortTh: 'ว่างงาน',
    titleTh: 'ยอดขอรับสวัสดิการว่างงาน',
    importance: 'low',
    source: 'DOL',
    referencePeriod: 'weekly',
  }),
  event({
    id: 'fomc-dec',
    at: '2026-12-09T19:00:00.000Z',
    kind: 'FOMC',
    shortTh: 'FOMC',
    titleTh: 'ผลการประชุม Fed (FOMC)',
    source: 'FED',
    referencePeriod: 'ประชุม 8-9 ธ.ค.',
    etDisplay: '2:00 p.m. ET',
  }),
  event({ id: 'cpi-dec', at: '2026-12-10T13:30:00.000Z', importance: 'medium' }),
];

/*
 * Reaction history, as a fixture. The shipped file is empty — no releases have
 * been backfilled into the calendar — so this is the only way to see the block
 * render at all, and none of these session dates is offered as a real
 * publication date.
 */
const REACTIONS: Record<ReleaseTiming, ReactionRow[]> = {
  beforeOpen: [
    { eventId: 'cpi-jun', kind: 'CPI', sessionDate: '2026-06-10', previousSessionDate: '2026-06-09', close: 100, previousClose: 99.58, changePercent: 0.42 },
    { eventId: 'cpi-jul', kind: 'CPI', sessionDate: '2026-07-14', previousSessionDate: '2026-07-13', close: 100, previousClose: 101.11, changePercent: -1.1 },
    { eventId: 'cpi-aug', kind: 'CPI', sessionDate: '2026-08-12', previousSessionDate: '2026-08-11', close: 100, previousClose: 99.8, changePercent: 0.2 },
  ],
  intraday: [],
  afterClose: [],
};

/*
 * The published numbers for the December CPI row, as a fixture.
 *
 * The shipped file holds one real figure — August's NFP — and the calendar in
 * this test is December, so nothing would render without this. The ids come
 * from the table for the reason `figures.test.ts` sets out.
 */
const FIGURES: FigureRow[] = [
  {
    eventId: 'cpi-dec',
    kind: 'CPI',
    seriesId: BLS_SERIES.CPI!.seriesId,
    adjustment: BLS_SERIES.CPI!.adjustment,
    unit: BLS_SERIES.CPI!.unit,
    latest: {
      year: 2026, period: 'M11', periodLabel: 'November 2026',
      periodLabelTh: 'พ.ย. 2569', value: 334.512, footnotes: [],
    },
    previous: {
      year: 2026, period: 'M10', periodLabel: 'October 2026',
      periodLabelTh: 'ต.ค. 2569', value: 333.918, footnotes: [],
    },
  },
  {
    eventId: 'fomc-dec',
    kind: 'NFP',
    seriesId: BLS_SERIES.NFP!.seriesId,
    adjustment: BLS_SERIES.NFP!.adjustment,
    unit: BLS_SERIES.NFP!.unit,
    latest: {
      year: 2026, period: 'M11', periodLabel: 'November 2026',
      periodLabelTh: 'พ.ย. 2569', value: 159075,
      footnotes: ['preliminary'],
    },
    previous: null,
  },
];

function render(
  now: string,
  params: {
    monthParam?: string;
    dayParam?: string;
    reactionBuckets?: Record<ReleaseTiming, ReactionRow[]>;
    figureRows?: FigureRow[];
  } = {},
  events: MarketEvent[] = EVENTS,
  releases?: Record<string, ReleaseView>,
  sameTime?: SameTimeView[],
) {
  const view = buildMarketEventsMonthView({ now, events, ...params });
  if (!view) throw new Error('the view should build for a valid instant');
  act(() => root.render(<MonthCalendar view={view} releases={releases} sameTime={sameTime} />));
  return view;
}

const text = () => container.textContent ?? '';
const at = (selector: string) => container.querySelector<HTMLElement>(selector);
const cell = (dayKey: string) => at(`[data-testid="market-events-cell-${dayKey}"]`);

describe('the month calendar', () => {
  it('draws seven Monday-first columns', () => {
    render('2026-11-10T04:00:00.000Z');
    const headings = [...container.querySelectorAll('[role="presentation"] > div')]
      .map((node) => node.textContent);
    expect(headings).toEqual(['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.']);
  });

  it('states the month in the Buddhist era and counts what is in it', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(at('[data-testid="market-events-month"]')?.textContent).toBe('พฤศจิกายน 2569');
    expect(at('[data-testid="market-events-month-total"]')?.textContent).toBe('2 รายการ');
  });

  it('renders no undefined, null or NaN', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(text()).not.toMatch(/undefined|null|NaN/);
    expect(container.innerHTML).not.toMatch(/href="[^"]*undefined/);
  });
});

describe('walking to another month', () => {
  it('links each arrow to the month it steps to', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(at('[data-testid="market-events-prev-month"]')?.getAttribute('href'))
      .toBe('/market-events?m=2026-10');
    expect(at('[data-testid="market-events-next-month"]')?.getAttribute('href'))
      .toBe('/market-events?m=2026-12');
  });

  /*
   * A dead arrow is DISABLED AND STILL THERE. One that vanished would slide the
   * other under the reader's thumb, so the control that meant "back" last month
   * means "forward" this one.
   */
  it('leaves the arrow in place and disables it at the end of the calendar', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2026-12' });
    const next = at('[data-testid="market-events-next-month"]');
    expect(next).not.toBeNull();
    expect(next?.tagName).toBe('BUTTON');
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect(next?.getAttribute('href')).toBeNull();
    expect(at('[data-testid="market-events-prev-month"]')?.tagName).toBe('A');
  });

  it('leaves the arrow in place and disables it at the start of the calendar', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2026-10' });
    expect(at('[data-testid="market-events-prev-month"]')?.tagName).toBe('BUTTON');
    expect(at('[data-testid="market-events-next-month"]')?.tagName).toBe('A');
  });

  it('names each arrow for a reader who cannot see which way it points', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(at('[data-testid="market-events-prev-month"]')?.getAttribute('aria-label'))
      .toBe('เดือนก่อนหน้า');
    expect(at('[data-testid="market-events-next-month"]')?.getAttribute('aria-label'))
      .toBe('เดือนถัดไป');
  });
});

describe('the cells', () => {
  it('links every day in the month to itself, quiet ones included', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(cell('2026-11-25')?.getAttribute('href'))
      .toBe('/market-events?m=2026-11&d=2026-11-25');
    // A day with nothing on it is still an answer, so it is still tappable.
    expect(cell('2026-11-14')?.getAttribute('href'))
      .toBe('/market-events?m=2026-11&d=2026-11-14');
  });

  it('does not make a padding day tappable', () => {
    render('2026-11-10T04:00:00.000Z');
    const outside = container.querySelectorAll('[data-testid="market-events-cell-outside"]');
    expect(outside.length).toBeGreaterThan(0);
    for (const node of outside) expect(node.tagName).not.toBe('A');
  });

  it('draws one mark per release on the day, and none on a quiet one', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(cell('2026-12-10')?.querySelectorAll('[aria-hidden="true"] > span')).toHaveLength(2);
    expect(cell('2026-12-09')?.querySelectorAll('[aria-hidden="true"] > span')).toHaveLength(0);
  });

  /*
   * COLOUR IS NEVER THE ONLY CHANNEL. Without this label the three dot hues are
   * the entire content of a cell on a phone.
   */
  it('says the date, the count and every importance in words on each cell', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(cell('2026-12-10')?.getAttribute('aria-label'))
      .toBe('10 ธ.ค. 2569 2 รายการ: สำคัญมาก, สำคัญปานกลาง');
    expect(cell('2026-12-09')?.getAttribute('aria-label')).toBe('9 ธ.ค. 2569 ไม่มีรายการ');
  });

  it('offers a legend naming every mark it draws', () => {
    render('2026-11-10T04:00:00.000Z');
    const legend = at('[data-testid="market-events-legend"]');
    expect(legend?.textContent).toContain('สำคัญมาก');
    expect(legend?.textContent).toContain('สำคัญปานกลาง');
    expect(legend?.textContent).toContain('ติดตามได้');
  });

  it('marks today and the selected day with different shapes, not just colours', () => {
    render('2026-11-10T04:00:00.000Z', { dayParam: '2026-11-25' });
    expect(cell('2026-11-10')?.dataset.today).toBe('true');
    expect(cell('2026-11-10')?.dataset.selected).toBeUndefined();
    expect(cell('2026-11-25')?.dataset.selected).toBe('true');
    expect(cell('2026-11-25')?.getAttribute('aria-current')).toBe('date');
    expect(cell('2026-11-10')?.getAttribute('aria-current')).toBeNull();
  });

  it('names the most watched release from sm: up, and counts the rest', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(cell('2026-12-10')?.textContent).toContain('FOMC');
    expect(cell('2026-12-10')?.textContent).toContain('+1');
  });
});

describe('the day panel', () => {
  it('opens under the grid rather than over it, and is not a dialog', () => {
    render('2026-12-10T04:00:00.000Z');
    const panel = at('[data-testid="market-events-day-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute('role')).toBeNull();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // Underneath means underneath: the grid is still in the document above it.
    expect(at('[data-testid="market-events-calendar"]')?.nextElementSibling).toBe(panel);
  });

  it('shows every release on the selected day, with the Thai clock and no agency', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(at('[data-testid="market-events-panel-count"]')?.textContent).toBe('2 รายการ');
    const fomc = at('[data-testid="market-events-panel-item-fomc-dec"]');
    expect(fomc?.textContent).toContain('02:00');
    expect(fomc?.textContent).toContain('ผลการประชุม Fed (FOMC)');
    expect(fomc?.textContent).not.toContain('FED');
    expect(at('[data-testid="market-events-panel-importance-fomc-dec"]')?.textContent)
      .toBe('สำคัญมาก');
  });

  /*
   * The row builder is shared with the feed, so the ET note is the same rule in
   * both places — the December statement is filed under Thursday the 10th in
   * Bangkok and was reported in New York on Wednesday the 9th.
   */
  it('gives the American date on a row whose dateline differs, and only on those rows', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(at('[data-testid="market-events-panel-et-fomc-dec"]')?.textContent)
      .toBe('ตามเวลาสหรัฐคือ 9 ธ.ค. 2569');
    expect(at('[data-testid="market-events-panel-et-cpi-dec"]')).toBeNull();
  });

  it('heads today in words and keeps the checkable date beside it', () => {
    render('2026-11-10T04:00:00.000Z');
    const panel = at('[data-testid="market-events-day-panel"]');
    expect(panel?.textContent).toContain('วันนี้');
    expect(panel?.textContent).toContain('วันอังคารที่ 10 พฤศจิกายน 2569');
  });

  it('heads any other day with its Buddhist-era date', () => {
    render('2026-11-10T04:00:00.000Z', { dayParam: '2026-11-25' });
    expect(at('[data-testid="market-events-day-panel"]')?.textContent)
      .toContain('วันพุธที่ 25 พฤศจิกายน 2569');
  });

  it('says a quiet day is quiet rather than showing an empty list', () => {
    render('2026-11-10T04:00:00.000Z', { dayParam: '2026-11-14' });
    expect(at('[data-testid="market-events-panel-count"]')?.textContent).toBe('0 รายการ');
    expect(at('[data-testid="market-events-panel-quiet"]')?.textContent)
      .toContain('ไม่มีตัวเลขเศรษฐกิจตามกำหนด');
  });
});

describe('a month the calendar cannot speak for', () => {
  it('says where the calendar actually reaches instead of drawing a silent empty month', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2027-03' });
    expect(at('[data-testid="market-events-coverage"]')?.textContent)
      .toBe('ปฏิทินนี้มีข้อมูลถึงเดือน ธันวาคม 2569 จึงยังไม่ครอบคลุมเดือนนี้');
    expect(at('[data-testid="market-events-month"]')?.textContent).toBe('มีนาคม 2570');
  });

  /*
   * "0 รายการ" is the exact sentence the coverage note exists to refuse, and it
   * would have been printed one line above it.
   */
  it('prints no count for a month it cannot count', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2027-03' });
    expect(at('[data-testid="market-events-month-total"]')).toBeNull();
    expect(text()).not.toContain('0 รายการ');
  });

  it('draws its cells faint and stops making them tappable', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2027-03' });
    expect(container.innerHTML).toContain('opacity-40');
    expect(cell('2027-03-04')?.tagName).toBe('DIV');
    expect(container.querySelectorAll('[data-testid^="market-events-cell-2027"]').length)
      .toBeGreaterThan(0);
  });

  it('opens no day panel and offers no legend there', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2027-03' });
    expect(at('[data-testid="market-events-day-panel"]')).toBeNull();
    expect(at('[data-testid="market-events-legend"]')).toBeNull();
  });

  it('still offers the arrow that walks back toward the calendar', () => {
    render('2026-11-10T04:00:00.000Z', { monthParam: '2027-03' });
    expect(at('[data-testid="market-events-prev-month"]')?.getAttribute('href'))
      .toBe('/market-events?m=2027-02');
    expect(at('[data-testid="market-events-next-month"]')?.tagName).toBe('BUTTON');
  });

  it('says an empty calendar is empty rather than showing a blank month', () => {
    render('2026-11-10T04:00:00.000Z', {}, []);
    expect(at('[data-testid="market-events-coverage"]')?.textContent)
      .toBe('ยังไม่มีข้อมูลปฏิทินเศรษฐกิจในระบบ');
    expect(at('[data-testid="market-events-day-panel"]')).toBeNull();
  });
});

/*
 * ===========================================================================
 * THE CELLS HAVE TO LOOK LIKE A TABLE
 * ===========================================================================
 * `gap-px` was reserving a one-pixel gap between every cell and the gap showed
 * the panel surface — the same colour as the cells — so the month read as
 * numbers floating in a box rather than as a grid. Painting the CONTAINER is
 * what turns the gaps into rules, and it is the reason each cell then has to be
 * opaque: a translucent cell composites over `--border` and goes grey.
 *
 * These pin the mechanism, not the appearance, because the appearance is
 * checked with pixels in `qa:events-calendar-theme`.
 */
describe('the grid lines', () => {
  const dayGrid = () => cell('2026-11-10')?.parentElement ?? null;

  it('draws the rules by showing the container between the cells', () => {
    render('2026-11-10T04:00:00.000Z');
    const grid = dayGrid();
    expect(grid?.className).toContain('gap-px');
    expect(grid?.className).toContain('bg-[var(--border)]');
  });

  /*
   * The rules must be INNER ONLY. The container is the size of the cells it
   * holds, so its colour shows between them and nowhere else — a rule around
   * the whole month, inside a panel, is a card inside a card.
   */
  it('puts no border around the month itself', () => {
    render('2026-11-10T04:00:00.000Z');
    const grid = dayGrid();
    expect(grid?.className).not.toMatch(/(^|\s)(border|ring|p-|px-|py-)/);
  });

  /*
   * EVERY cell, padding days included, or the rule colour shows through the
   * ones that are not covered and the month grows patches.
   */
  it('gives every cell an opaque background, padding days included', () => {
    render('2026-11-10T04:00:00.000Z');
    const cells = [
      ...container.querySelectorAll<HTMLElement>('[data-testid^="market-events-cell-"]'),
    ];
    expect(cells.length).toBeGreaterThan(28);
    for (const node of cells) {
      expect(node.className, `${node.dataset.testid} must paint its own background`)
        .toMatch(/bg-\[var\(--surface/);
    }
  });

  /*
   * A rounded cell in a ruled grid leaves four wedges of rule colour at every
   * intersection. The selected day's ring is inset for the same reason — an
   * outset ring would sit on top of its neighbours' rules.
   */
  it('squares the cells off so the intersections stay clean', () => {
    render('2026-11-10T04:00:00.000Z', { dayParam: '2026-11-25' });
    for (const node of container.querySelectorAll<HTMLElement>('[data-testid^="market-events-cell-"]')) {
      expect(node.className, `${node.dataset.testid} must not round its corners`)
        .not.toMatch(/rounded/);
    }
    expect(cell('2026-11-25')?.className).toContain('ring-inset');
  });

  /*
   * ONE background class per cell. `bg-[var(--surface)]` and
   * `bg-[var(--surface-hover)]` have equal specificity, so a cell carrying both
   * renders whichever Tailwind happened to emit last — correct until the day
   * the build order changes.
   */
  it('lets each cell choose one background rather than layering two', () => {
    render('2026-11-10T04:00:00.000Z', { dayParam: '2026-11-25' });
    for (const node of container.querySelectorAll<HTMLElement>('[data-testid^="market-events-cell-"]')) {
      /*
        UNPREFIXED classes only. `hover:bg-…` is a pseudo-class and outranks the
        base by specificity rather than by emit order, so it is not one of the
        two racing — counting it would forbid the hover state.
      */
      const backgrounds = node.className
        .split(/\s+/)
        .filter((name) => /^bg-\[var\(--surface/.test(name));
      expect(backgrounds.length, `${node.dataset.testid} has ${backgrounds.join(' + ')}`)
        .toBeLessThanOrEqual(1);
    }
  });
});

/*
 * ===========================================================================
 * A DAY WITH SOMETHING ON IT LOOKS DIFFERENT FROM A DAY WITHOUT
 * ===========================================================================
 * The wash is drawn from the SAME tokens as the importance chip and the dot —
 * `--negative-soft`, `--warning-soft` — so a reader meets one colour per rank
 * across the whole feature rather than three separate vocabularies for one
 * three-word ranking.
 *
 * COLOUR IS NEVER THE ONLY CHANNEL, and that is the assertion that matters
 * most here: every washed cell also names its releases and their importance in
 * Thai words in its `aria-label`, and prints one dot per release. A reader who
 * cannot separate the hues loses nothing.
 */
describe('the importance wash', () => {
  const washOf = (dayKey: string) => cell(dayKey)?.querySelector<HTMLElement>('span');
  /*
    UNPREFIXED classes only. `group-hover:bg-…` is a state, not the resting
    background, and counting it would make every quiet cell look washed and
    every washed cell look like it was painted in the hover colour.
  */
  const resting = (node: HTMLElement | null | undefined) => (node?.className ?? '')
    .split(/\s+/)
    .filter((name) => !name.includes(':'))
    .join(' ');

  it('washes a day with releases and leaves a quiet day alone', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(cell('2026-11-10')?.dataset.importance).toBe('high');
    expect(washOf('2026-11-10')?.className).toContain('bg-[var(--negative-soft)]');

    // Nothing on the 12th, so nothing behind it.
    expect(cell('2026-11-12')?.dataset.importance).toBeUndefined();
    expect(resting(washOf('2026-11-12'))).not.toMatch(/bg-\[var\(--/);
  });

  it('gives each of the three ranks its own colour', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(cell('2026-11-25')?.dataset.importance).toBe('low');
    expect(washOf('2026-11-25')?.className).toContain('bg-[var(--surface-elevated)]');

    render('2026-10-15T04:00:00.000Z');
    expect(cell('2026-10-15')?.dataset.importance).toBe('medium');
    expect(washOf('2026-10-15')?.className).toContain('bg-[var(--warning-soft)]');
  });

  /*
   * 10 December carries the FOMC statement (high) and a CPI print (medium).
   * The cell has to say high — a day is as important as the most important
   * thing on it, and washing it amber would understate the busiest day of the
   * month.
   */
  it('takes the highest rank on a day that holds several', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(cell('2026-12-10')?.dataset.importance).toBe('high');
    expect(washOf('2026-12-10')?.className).toContain('bg-[var(--negative-soft)]');
  });

  /*
   * The low wash must not be the hover and selection colour. A day painted in
   * `--surface-hover` permanently looks like a day being pointed at.
   */
  it('does not paint a low day in the colour that means hovered or selected', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(resting(washOf('2026-11-25'))).not.toContain('bg-[var(--surface-hover)]');
  });

  it('says the importance in Thai words, so the colour is never the only channel', () => {
    render('2026-12-10T04:00:00.000Z');
    const label = cell('2026-12-10')?.getAttribute('aria-label') ?? '';
    expect(label).toContain('สำคัญมาก');
    expect(label).toContain('สำคัญปานกลาง');
    // And the count is a shape as well: one dot per release.
    expect(cell('2026-12-10')?.querySelectorAll('span.rounded-full').length).toBeGreaterThan(1);
  });

  it('gives every washed cell a label, whatever the rank', () => {
    for (const now of ['2026-10-15T04:00:00.000Z', '2026-11-10T04:00:00.000Z', '2026-12-10T04:00:00.000Z']) {
      render(now);
      for (const node of container.querySelectorAll<HTMLElement>('[data-testid^="market-events-cell-"][data-importance]')) {
        expect(node.getAttribute('aria-label'), `${node.dataset.testid} is washed but unlabelled`)
          .toBeTruthy();
      }
    }
  });

  /*
   * The wash rides on an inner box because the cell itself has to stay opaque
   * over the grid's rule colour — a translucent cell composites over
   * `--border` and goes grey. If it ever moves onto the cell, this fails.
   */
  it('keeps the cell opaque and puts the wash on the box inside it', () => {
    /*
      Checked on a day that is washed but NOT selected. The selected day paints
      itself `--surface-hover` — opaque as well, so it would pass without
      testing the ordinary case. In this view today is the 10th and the panel
      opens on it, which leaves the 25th as the washed day nobody is pointing
      at.
    */
    render('2026-11-10T04:00:00.000Z');
    const node = cell('2026-11-25');
    expect(node?.dataset.importance).toBe('low');
    expect(node?.dataset.selected).toBeUndefined();
    expect(node?.className).toContain('bg-[var(--surface)]');
    // The wash token is on the inner box and on nothing else.
    expect(node?.className).not.toContain('--surface-elevated');
    expect(washOf('2026-11-25')?.className).toContain('bg-[var(--surface-elevated)]');
  });

  it('names no colour of its own anywhere on the grid', () => {
    render('2026-12-10T04:00:00.000Z');
    const grid = cell('2026-12-10')?.parentElement;
    expect(grid?.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(grid?.innerHTML).not.toMatch(/rgb\(|hsl\(/);
  });
});

/*
 * ===========================================================================
 * THE HEADING ROW IS NOT PART OF THE TABLE
 * ===========================================================================
 * `จ. อ. พ. พฤ. ศ. ส. อา.` sat one pixel above the first row of dates, in the
 * same weight, at a LARGER size than the dates — `app/globals.css` floors
 * `.text-[10px]` at 12px so the headings rendered at 12 and the day numbers at
 * 11. The hierarchy was upside down and the two read as a single block.
 *
 * Size is not the lever available here: going below the floor would fight the
 * rule that exists so small Thai labels stay legible. So the separation is a
 * rule, air, and weight — and these pin all three, because any one of them
 * alone was already there and was not enough.
 */
describe('the weekday headings', () => {
  const headings = () => at('[data-testid="market-events-weekdays"]');
  const headingCells = () => [
    ...container.querySelectorAll<HTMLElement>('[data-testid="market-events-weekdays"] > div'),
  ];

  it('still names the seven days, Monday first', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(headingCells().map((node) => node.textContent))
      .toEqual(['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.']);
  });

  /*
   * The rule is the SAME token the grid lines are drawn in, so the row above
   * the table is closed off by the line that already separates the cells rather
   * than by a second kind of edge.
   */
  it('closes the row off with the same rule the grid is drawn in', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(headings()?.className).toContain('border-b');
    expect(headings()?.className).toContain('border-[var(--border)]');
  });

  it('leaves air between itself and the first row of dates', () => {
    render('2026-11-10T04:00:00.000Z');
    const className = headings()?.className ?? '';
    expect(className, 'the headings need padding under the words').toMatch(/\bpb-\d/);
    expect(className, 'and a margin under the rule').toMatch(/\bmb-/);
  });

  /*
   * WEIGHT AND COLOUR, in the right direction. The headings must be lighter and
   * fainter than the numbers beneath them; before this they were neither, and
   * the day numbers are what a reader is actually looking for.
   */
  it('reads as a fainter, lighter layer than the dates under it', () => {
    render('2026-11-10T04:00:00.000Z');
    const heading = headingCells()[0];
    expect(heading?.className).toContain('font-normal');
    expect(heading?.className).not.toContain('font-medium');
    expect(heading?.className).toContain('text-[var(--text-muted)]');

    // The date it sits above is the stronger of the two.
    const number = cell('2026-11-12')?.querySelector('[data-day-number]');
    expect(number?.className).toContain('text-[var(--text-secondary)]');
  });

  /*
   * The headings are decoration for the table below them, so they stay out of
   * the accessibility tree — the cells already name their own dates in full.
   */
  it('stays out of the accessibility tree', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(headings()?.getAttribute('role')).toBe('presentation');
  });

  it('names no colour of its own', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(headings()?.outerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(headings()?.outerHTML).not.toMatch(/rgb\(|hsl\(/);
  });
});

/*
 * ===========================================================================
 * THE PUBLISHED NUMBERS, UNDER THE ROW THEY BELONG TO
 * ===========================================================================
 * The panel is where a reader who tapped a date finds out what the release
 * actually said. Two levels, the month each is about, and the unit that makes
 * them readable — a number without its unit is a digit string, and two months
 * without their labels cannot be told apart.
 */
describe('the published figures in the day panel', () => {
  const figureBlock = (eventId: string) =>
    at(`[data-testid="market-events-panel-figure-${eventId}"]`);

  it('prints both months, each with its unit, and the change between them', () => {
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES });
    const block = figureBlock('cpi-dec');
    expect(block).not.toBeNull();
    expect(block?.textContent).toContain('ตัวเลขที่ประกาศ');
    expect(block?.textContent).toContain('พ.ย. 2569');
    expect(block?.textContent).toContain('334.512');
    expect(block?.textContent).toContain('ต.ค. 2569');
    expect(block?.textContent).toContain('333.918');
    // The unit, on both readings, and the change with its own.
    expect(block?.textContent).toContain('ดัชนี');
    expect(block?.textContent).toContain('+0.594%');
  });

  /*
   * A DASH IS NOT AN ANSWER. Most releases on this calendar have not happened,
   * so the absent case is the usual one and it has to render nothing at all —
   * no heading, no placeholder, nothing for a reader to interpret.
   */
  it('renders nothing at all for a release with no published figure', () => {
    render('2026-12-10T04:00:00.000Z', { figureRows: [] });
    expect(figureBlock('cpi-dec')).toBeNull();
    expect(text()).not.toContain('ตัวเลขที่ประกาศ');
    // And no stray dash anywhere the block would have been.
    const panel = at('[data-testid="market-events-day-panel"]');
    expect(panel?.textContent).not.toMatch(/—\s*$/);
  });

  it('flags a preliminary number and keeps the agency wording under it', () => {
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES });
    const badge = at('[data-testid="market-events-panel-figure-fomc-dec-preliminary"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain('จะถูกแก้');
    expect(badge?.textContent).toContain('preliminary');
  });

  it('flags nothing when the number is final', () => {
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES });
    expect(at('[data-testid="market-events-panel-figure-cpi-dec-preliminary"]')).toBeNull();
  });

  it('says none of the words a published figure is not allowed to imply', () => {
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES });
    for (const phrase of EVENT_FIGURE_MUST_NOT_SAY) {
      expect(text(), `the panel must not say "${phrase}"`).not.toContain(phrase);
    }
  });
});

describe('actual, forecast and previous in the day panel', () => {
  const RELEASE: ReleaseView = {
    metricLabel: 'CPI YoY', actualLabel: '3.7%', actualPending: false,
    forecastLabel: '3.5%',
    previousLabel: '3.4%', previousRevised: true, comparisonTh: 'สูงกว่าคาด', hasSource: true, outlook: null,
  };
  const slot = (name: string) => at(`[data-testid="market-events-panel-release-cpi-dec${name}"]`);

  it('prints the three slots, the metric, and the revision, and names no source', () => {
    render('2026-12-10T04:00:00.000Z', {}, EVENTS, { 'cpi-dec': RELEASE });
    expect(at('[data-testid="market-events-panel-meta-cpi-dec"]')?.textContent).toBe('20:30 · CPI YoY · พฤศจิกายน 2026');
    expect(slot('-actual')?.textContent).toBe('ตัวเลขจริง3.7%▲ สูงกว่าคาด');
    expect(slot('-forecast')?.textContent).toBe('ตลาดคาด3.5%');
    expect(slot('-previous')?.textContent).toBe('ครั้งก่อน3.4%ปรับแล้ว');
    expect(text()).not.toMatch(/biquote|ข้อมูลตัวเลขจาก/);
    // The day's other release was given no figures and draws no slots.
    expect(at('[data-testid="market-events-panel-release-fomc-dec"]')).toBeNull();
    expect(cell('2026-12-10')?.textContent).not.toContain('3.7');
  });

  it.each([
    ['สูงกว่าคาด', '▲ สูงกว่าคาด', '--positive'], ['สูงกว่าคาดเล็กน้อย', '▲ สูงกว่าคาด', '--positive'],
    ['ต่ำกว่าคาด', '▼ ต่ำกว่าคาด', '--negative'], ['ต่ำกว่าคาดเล็กน้อย', '▼ ต่ำกว่าคาด', '--negative'],
    ['ตามคาด', 'ตามคาด', null], [null, undefined, null],
  ] as const)('says where the actual landed in words and in colour: %s', (comparisonTh, shown, token) => {
    render('2026-12-10T04:00:00.000Z', {}, EVENTS, { 'cpi-dec': { ...RELEASE, comparisonTh } });
    expect(slot('-comparison')?.textContent).toBe(shown);
    // The number and the words under it, and nothing else in the card.
    expect(slot('')!.outerHTML.match(/--(positive|negative)/g) ?? []).toEqual(token ? [token, token] : []);
  });

  it('keeps the old numbers inside the fold, with or without an outlook', () => {
    const history = [{ periodTh: 'ต.ค. 2569', valueLabel: '3.6%' }];
    render('2026-12-10T04:00:00.000Z', {}, EVENTS, { 'cpi-dec': { ...RELEASE, history } });
    expect(slot('-more')?.contains(slot('-history'))).toBe(true);
    expect(slot('-history')?.textContent).toContain('ต.ค. 25693.6%');
  });

  it('draws one card per release, coloured by its importance', () => {
    render('2026-12-10T04:00:00.000Z');
    const cards = [...container.querySelectorAll<HTMLElement>('.event-card')];
    expect(cards.map((card) => card.dataset.importance)).toEqual(['high', 'medium']);
    expect(at('[data-testid="market-events-calendar"]')?.querySelector('.event-card')).toBeNull();
  });

  /** What a reader sees before opening anything. */
  const closedText = (selector: string) => {
    const copy = at(selector)!.cloneNode(true) as Element;
    copy.querySelectorAll('details').forEach((node) => node.remove());
    return copy.textContent;
  };

  it('prints the three cases before a release, with the reason, the warning and the disclaimer', () => {
    render('2026-12-10T04:00:00.000Z', {}, EVENTS, {
      'cpi-dec': {
        ...RELEASE,
        outlook: {
          headingTh: 'ถ้าตัวเลขออกมา...', statusTh: 'รอตัวเลขอัปเดต', introTh: null, summary: null, revisionTh: null,
          cases: [{ id: 'high', titleTh: 'สูงกว่าคาด', stocks: 'มีโอกาสลง', gold: 'มีโอกาสลง', bodyTh: 'เพราะดอกเบี้ย' }],
        },
      },
    }, [{ noteTh: 'CPI กับ GDP ออกเวลาเดียวกัน ผลอาจหักล้างกัน', overall: null }]);
    for (const part of ['ถ้าตัวเลขออกมา...', 'รอตัวเลขอัปเดต', 'หุ้น: มีโอกาสลง', 'ทอง: มีโอกาสลง', 'เพราะดอกเบี้ย']) {
      expect(slot('-outlook')?.textContent).toContain(part);
    }
    expect(slot('-outlook-more')?.hasAttribute('open')).toBe(false);
    expect(closedText('[data-testid="market-events-panel-release-cpi-dec-outlook"]'))
      .toBe('รอตัวเลขอัปเดตถ้าตัวเลขออกมา...สูงกว่าคาดหุ้น: มีโอกาสลงทอง: มีโอกาสลง');
    expect(text().split('ไม่ใช่คำแนะนำการลงทุน')).toHaveLength(2);
    expect(slot('-outlook')?.outerHTML).not.toMatch(/--positive|--negative/);
    expect(at('[data-testid="market-events-same-time-note"]')?.textContent).toContain('หักล้างกัน');
  });

  it('prints one summary after a release, and the combined one above it', () => {
    render('2026-12-10T04:00:00.000Z', {}, EVENTS, {
      'cpi-dec': {
        ...RELEASE,
        outlook: {
          headingTh: 'สูงกว่าคาด 0.2 จุดเปอร์เซ็นต์: หุ้นและทองมีโอกาสลง', statusTh: null, introTh: null, cases: [],
          summary: { resultTh: 'สูงกว่าคาด', stocks: 'มีโอกาสลง', gold: 'มีโอกาสลง', bodyTh: 'เนื้อความ', watchTh: 'บอนด์ยีลด์' },
          revisionTh: 'ครั้งก่อนถูกปรับจาก 3.3% เป็น 3.4%',
        },
      },
    }, [{ noteTh: null, overall: { headingTh: 'ภาพรวม CPI กับ GDP', stocks: 'ไปได้สองทาง', gold: 'มีโอกาสลง', bodyTh: 'เอนไปทาง CPI' } }]);
    for (const part of ['0.2 จุดเปอร์เซ็นต์', 'หุ้น: มีโอกาสลง', 'เนื้อความ', 'ดูต่อ: บอนด์ยีลด์', '3.3% เป็น 3.4%']) {
      expect(slot('-outlook')?.textContent).toContain(part);
    }
    expect(slot('-outlook')?.querySelectorAll('li')).toHaveLength(0);
    const overall = at('[data-testid="market-events-overall"]');
    for (const part of ['ภาพรวม CPI กับ GDP', 'หุ้น: ไปได้สองทาง', 'เอนไปทาง CPI']) {
      expect(overall?.textContent).toContain(part);
    }
    expect(closedText('[data-testid="market-events-panel-release-cpi-dec-outlook"]')).toBe('หุ้น: มีโอกาสลงทอง: มีโอกาสลง');
    expect(closedText('[data-testid="market-events-overall"]')).toBe('ภาพรวมหุ้น: ไปได้สองทางทอง: มีโอกาสลง');
    // Once for the day, and never hidden behind a tap.
    expect(closedText('[data-testid="market-events-day-panel"]')!.split('ไม่ใช่คำแนะนำการลงทุน')).toHaveLength(2);
    expect(at('[data-testid="market-events-same-time-note"]')).toBeNull();
  });

  it('never shows two sources under one release', () => {
    const bls = () => at('[data-testid="market-events-panel-figure-cpi-dec"]');
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES }, EVENTS, { 'cpi-dec': RELEASE });
    expect(bls()).toBeNull();
    render('2026-12-10T04:00:00.000Z', { figureRows: FIGURES }, EVENTS, {
      'cpi-dec': { ...RELEASE, hasSource: false },
    });
    expect(bls()).not.toBeNull();
    expect(slot('')).toBeNull();
  });
});

describe('what the calendar refuses to do', () => {
  /*
   * A calendar that scrolls sideways has given up the one property that makes
   * it a calendar. `MarketEventsCard.test.tsx` asserts the same about the card;
   * the page is the surface where "just let it scroll" is most tempting.
   */
  it('lays the month out in a grid that cannot overflow its container', () => {
    render('2026-11-10T04:00:00.000Z');
    const calendar = at('[data-testid="market-events-calendar"]');
    expect(calendar?.innerHTML).not.toContain('overflow-x-auto');
    expect(calendar?.innerHTML).not.toContain('snap-x');
    expect(calendar?.innerHTML).toContain('grid-cols-7');
  });

  it('says none of the words the product does not say', () => {
    for (const params of [{}, { monthParam: '2027-03' }, { dayParam: '2026-11-14' }]) {
      render('2026-11-10T04:00:00.000Z', params);
      for (const phrase of [...CARD_MUST_NOT_SAY, ...NEVER_SAY]) {
        expect(text(), `the calendar must not say "${phrase}"`).not.toContain(phrase);
      }
    }
  });

  it('makes no claim about what a release will do', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(text()).not.toMatch(/คาดว่า|น่าจะ|มักจะ|ทำนาย|แนวโน้มว่า|ส่งผลให้ราคา/);
  });

  it('names no holding and no ticker anywhere on the grid', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(text()).not.toMatch(/NVDA|AAPL|หุ้นเทค|กลุ่มเทคโนโลยี/);
  });
});

describe('what the index did the last few times a release was published', () => {
  const reaction = () => at('[data-testid="market-events-panel-reaction-cpi-nov"]');

  /*
   * ===========================================================================
   * THE STATE THE PRODUCT SHIPS IN TODAY
   * ===========================================================================
   * No releases have been backfilled, so there is no history for any row, and
   * the whole block must be ABSENT — not a heading over a dash, not "ไม่มีข้อมูล",
   * not a reserved empty strip. Any of those would be a permanent apology on
   * every row, and would invite a reader to wonder what is broken when the
   * answer is that nothing is.
   */
  it('renders nothing at all when there is no history — no heading, no dash, no gap', () => {
    render('2026-11-10T04:00:00.000Z');
    expect(container.querySelectorAll('[data-testid*="-reaction-"]')).toHaveLength(0);
    expect(text()).not.toContain('ครั้งก่อน');
    expect(text()).not.toContain('S&P 500');
    expect(text()).not.toContain('ไม่มีข้อมูล');
    expect(text()).not.toContain('—%');
  });

  it('states the earlier publications and what the numbers are of', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    expect(reaction()?.textContent).toContain('ครั้งก่อน ๆ');
    expect(reaction()?.textContent).toContain('S&P 500 วันนั้น');
  });

  it('prints each change signed, most recent first', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    const numbers = [...reaction()!.querySelectorAll('.font-mono')].map((node) => node.textContent);
    expect(numbers).toEqual(['+0.20%', '-1.10%', '+0.42%']);
  });

  /*
   * A percentage nobody can locate is not a fact a reader can check, and every
   * other figure in this feature is traceable to something they can go and look
   * at. Three dated closes are three facts; three undated ones are an assertion.
   */
  it('keeps the session date beside every number', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    expect(reaction()?.textContent).toContain('12 ส.ค. 2569');
    expect(reaction()?.textContent).toContain('14 ก.ค. 2569');
    expect(reaction()?.textContent).toContain('10 มิ.ย. 2569');
  });

  it('does not lean on colour: the sign is printed on every number', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    for (const node of reaction()!.querySelectorAll('.font-mono')) {
      expect(node.textContent).toMatch(/^[+-]/);
    }
  });

  /*
   * The row component is shared with the feed, and the feed answers a different
   * question — "what is still coming". Past percentages under a future release
   * would answer one nobody on that list asked.
   */
  it('appears in the day panel and nowhere else on the page', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    const found = [...container.querySelectorAll('[data-testid*="-reaction-"]')];
    expect(found).toHaveLength(1);
    expect(found[0].getAttribute('data-testid')).toBe('market-events-panel-reaction-cpi-nov');
    expect(at('[data-testid="market-events-day-panel"]')?.contains(found[0])).toBe(true);
  });

  it('shows no history on a release whose kind has none', () => {
    render('2026-12-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    // The December day holds an FOMC statement and a CPI print; only CPI has rows,
    // and the FOMC one reads a different bucket, which is empty.
    expect(at('[data-testid="market-events-panel-reaction-fomc-dec"]')).toBeNull();
  });

  it('says none of the words a measured number is not allowed to imply', () => {
    render('2026-11-10T04:00:00.000Z', { reactionBuckets: REACTIONS });
    for (const phrase of EVENT_REACTION_MUST_NOT_SAY) {
      expect(text(), `the calendar must not say "${phrase}"`).not.toContain(phrase);
    }
  });
});
