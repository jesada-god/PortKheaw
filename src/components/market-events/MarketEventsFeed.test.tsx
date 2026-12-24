// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CARD_MUST_NOT_SAY, NEVER_SAY } from '@/src/lib/presentation/banned-copy';
import { buildEventFeed, exposureNoteTh, splitFeedForPanel } from '@/src/lib/market-events/feed';
import type { MarketEvent } from '@/src/lib/market-events/types';
import { MarketEventsFeed } from './MarketEventsFeed';

/** Mounted and hydrated, for the reasons `MarketEventsCard.test.tsx` sets out. */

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

const EVENTS: MarketEvent[] = [
  event({ id: 'cpi', at: '2026-12-10T13:30:00.000Z' }),
  event({
    id: 'fomc',
    at: '2026-12-09T19:00:00.000Z',
    kind: 'FOMC',
    shortTh: 'FOMC',
    titleTh: 'ผลการประชุม Fed (FOMC)',
    source: 'FED',
    referencePeriod: 'ประชุม 8-9 ธ.ค.',
    etDisplay: '2:00 p.m. ET',
  }),
  event({ id: 'claims', at: '2026-12-11T13:30:00.000Z', kind: 'JOBLESS_CLAIMS', importance: 'low', source: 'DOL', titleTh: 'ยอดขอรับสวัสดิการว่างงาน' }),
  event({ id: 'ppi', at: '2026-12-15T13:30:00.000Z', kind: 'PPI', importance: 'medium', titleTh: 'เงินเฟ้อผู้ผลิต (PPI)' }),
];

function render(now: string, holdings = 6, events: MarketEvent[] = EVENTS) {
  const days = buildEventFeed({ now, events });
  act(() => root.render(
    <MarketEventsFeed days={days} exposureNoteTh={exposureNoteTh(holdings)} />,
  ));
  return days;
}

/** The page's own wiring: the feed as it renders BESIDE a panel showing one day. */
function renderBesidePanel(now: string, panelDayKey: string | null, events = EVENTS) {
  const split = splitFeedForPanel({
    days: buildEventFeed({ now, events }),
    panelDayKey,
  });
  act(() => root.render(
    <MarketEventsFeed
      days={split.days}
      hiddenDayKey={split.hiddenDayKey}
      exposureNoteTh={exposureNoteTh(6)}
    />,
  ));
  return split;
}

const text = () => container.textContent ?? '';

/*
 * ===========================================================================
 * THE PANEL AND THE FEED DREW THE SAME DAY, ONE UNDER THE OTHER
 * ===========================================================================
 * The panel opens on today, the feed starts at today, and the page printed
 * "วันนี้ · NFP" twice in a row. These pin the fix at the seam the page
 * actually uses — `splitFeedForPanel` feeding the component — rather than at
 * either half on its own, because the defect only existed where they met.
 */
describe('the feed beside the day panel', () => {
  it('does not repeat the day the panel is already showing', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2026-12-10T04:00:00.000Z', '2026-12-10');
    expect(hiddenDayKey).toBe('2026-12-10');
    expect(days.map((day) => day.dayKey)).toEqual(['2026-12-11', '2026-12-15']);
    expect(container.querySelector('[data-testid="market-events-day-2026-12-10"]')).toBeNull();
    // The heading it used to duplicate is gone from the feed entirely.
    expect(text()).not.toContain('วันนี้');
  });

  /*
   * THE REASON THE DAY IS REMOVED RATHER THAN THE FEED TRUNCATED.
   *
   * Starting the feed after the selected day would drop every day between
   * today and it — days that are still coming, on a list whose only job is
   * saying what is coming. Selecting the 15th must leave the 10th and the 11th
   * exactly where they were.
   */
  it('keeps every other upcoming day when a later day is selected', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2026-12-10T04:00:00.000Z', '2026-12-15');
    expect(hiddenDayKey).toBe('2026-12-15');
    expect(days.map((day) => day.dayKey)).toEqual(['2026-12-10', '2026-12-11']);
    expect(container.querySelector('[data-testid="market-events-day-2026-12-10"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="market-events-day-2026-12-11"]')).not.toBeNull();
  });

  it('removes nothing when the selected day has no rows of its own', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2026-12-10T04:00:00.000Z', '2026-12-12');
    expect(hiddenDayKey).toBeNull();
    expect(days.map((day) => day.dayKey)).toEqual(['2026-12-10', '2026-12-11', '2026-12-15']);
  });

  it('removes nothing when there is no panel at all', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2026-12-10T04:00:00.000Z', null);
    expect(hiddenDayKey).toBeNull();
    expect(days).toHaveLength(3);
  });

  /*
   * THE LAST DAY THE CALENDAR COVERS, which is the case the reporter asked
   * about: the panel holds the only thing left, so the feed is empty for a
   * reason that is not "nothing is scheduled".
   */
  it('says the remaining rows are in the panel rather than going silent', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2026-12-15T04:00:00.000Z', '2026-12-15');
    expect(days).toHaveLength(0);
    expect(hiddenDayKey).toBe('2026-12-15');
    const empty = container.querySelector('[data-testid="market-events-feed-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain('แผงด้านบน');
  });

  /*
   * And the OTHER empty state keeps its own sentence. Past the end of the file
   * nothing was removed, so blaming a panel would send a reader to look up at
   * a panel that has nothing in it either.
   */
  it('still says the calendar has run out when that is the actual reason', () => {
    const { days, hiddenDayKey } = renderBesidePanel('2027-01-05T04:00:00.000Z', '2027-01-05');
    expect(days).toHaveLength(0);
    expect(hiddenDayKey).toBeNull();
    const empty = container.querySelector('[data-testid="market-events-feed-empty"]');
    expect(empty?.textContent).toContain('ไม่มีรายการที่ยังมาไม่ถึง');
    expect(empty?.textContent).not.toContain('แผงด้านบน');
  });
});

describe('the market events feed', () => {
  it('shows figures but never a tendency', () => {
    act(() => root.render(
      <MarketEventsFeed
        days={buildEventFeed({ now: '2026-12-15T04:00:00.000Z', events: EVENTS })}
        exposureNoteTh=""
        releases={{ ppi: {
          metricLabel: 'PPI MoM', actualLabel: 'รอประกาศ', actualPending: true, forecastLabel: '—',
          previousLabel: '0.3%', previousRevised: false, comparisonTh: null, hasSource: true,
          history: [{ periodTh: 'ต.ค. 2569', valueLabel: '0.1%' }],
          outlook: {
            headingTh: 'ถ้าตัวเลขออกมา...', statusTh: null, introTh: null, summary: null, revisionTh: null,
            cases: [{ id: 'high', titleTh: 'สูงกว่าคาด', stocks: 'มีโอกาสลง', gold: 'มีโอกาสลง', bodyTh: 'เพราะ' }],
          },
        } }}
      />,
    ));
    expect(text()).toContain('ครั้งก่อน0.3%');
    expect(text()).toContain('ต.ค. 25690.1%');
    expect(text()).not.toContain('มีโอกาส');
  });

  it('stops 45 days ahead and says where the rest is', () => {
    render('2026-10-31T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-day-2026-12-15"]')).not.toBeNull();
    render('2026-10-30T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-day-2026-12-15"]')).toBeNull();
    expect(container.querySelector('[data-testid="market-events-feed-range"]')?.textContent).toContain('ปฏิทินด้านบน');
  });

  it('heads the first two days in words and keeps the checkable date beside them', () => {
    render('2026-12-10T04:00:00.000Z');
    const today = container.querySelector('[data-testid="market-events-day-2026-12-10"]');
    expect(today?.textContent).toContain('วันนี้');
    expect(today?.textContent).toContain('วันพฤหัสบดีที่ 10 ธันวาคม 2569');
    const tomorrow = container.querySelector('[data-testid="market-events-day-2026-12-11"]');
    expect(tomorrow?.textContent).toContain('พรุ่งนี้');
  });

  it('heads a later day with its Buddhist-era date', () => {
    render('2026-12-10T04:00:00.000Z');
    const later = container.querySelector('[data-testid="market-events-day-2026-12-15"]');
    expect(later?.textContent).toContain('วันอังคารที่ 15 ธันวาคม 2569');
  });

  it('counts the rows on each day', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-count-2026-12-10"]')?.textContent)
      .toBe('2 รายการ');
    expect(container.querySelector('[data-testid="market-events-count-2026-12-15"]')?.textContent)
      .toBe('1 รายการ');
  });

  it('prints the Thai clock time on every row', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-item-fomc"]')?.textContent)
      .toContain('02:00');
    expect(container.querySelector('[data-testid="market-events-item-cpi"]')?.textContent)
      .toContain('20:30');
  });

  it('names each release in Thai and labels how widely it is watched', () => {
    render('2026-12-10T04:00:00.000Z');
    const cpi = container.querySelector('[data-testid="market-events-item-cpi"]');
    expect(cpi?.textContent).toContain('เงินเฟ้อผู้บริโภค (CPI)');
    expect(container.querySelector('[data-testid="market-events-importance-cpi"]')?.textContent)
      .toBe('สำคัญมาก');
    expect(container.querySelector('[data-testid="market-events-importance-claims"]')?.textContent)
      .toBe('ติดตามได้');
  });

  /*
   * The whole reason the feed carries an ET note. This row is filed under
   * Thursday 10 December in Bangkok and was reported in New York on Wednesday
   * the 9th; a reader comparing against foreign coverage needs to know those
   * are the same event.
   */
  it('gives the American date on a row whose dateline differs, and only on those rows', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-et-fomc"]')?.textContent)
      .toBe('ตามเวลาสหรัฐคือ 9 ธ.ค. 2569');
    expect(container.querySelector('[data-testid="market-events-et-cpi"]')).toBeNull();
  });

  it('does not print the publishing agency: only news names its source', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-item-fomc"]')?.textContent)
      .not.toContain('FED');
    expect(container.querySelector('[data-testid="market-events-item-claims"]')?.textContent)
      .not.toContain('DOL');
  });

  /*
   * ===========================================================================
   * THE EXPOSURE LINE MAY COUNT, AND MAY NOT RELATE
   * ===========================================================================
   * A macro release lands on the whole market. How many symbols a reader holds
   * is a fact; which of them a given release moves more is a correlation
   * nothing in this codebase computed. The page states the first and must never
   * imply the second.
   */
  it('states exposure as a count of holdings', () => {
    render('2026-12-10T04:00:00.000Z', 6);
    const note = container.querySelector('[data-testid="market-events-exposure"]');
    expect(note?.textContent).toContain('คุณถือหุ้นอยู่ 6 ตัว');
    expect(note?.textContent).toContain('กระทบตลาดโดยรวม');
  });

  it('says so plainly when the reader holds nothing', () => {
    render('2026-12-10T04:00:00.000Z', 0);
    expect(container.querySelector('[data-testid="market-events-exposure"]')?.textContent)
      .toContain('ยังไม่มีหุ้นในพอร์ต');
    expect(text()).not.toContain('ถือหุ้นอยู่ 0');
  });

  it('claims no relationship between a release and any kind of holding', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(text()).not.toMatch(
      /มักจะ|มักกระทบ|กระทบกลุ่ม|หุ้นเทค|กลุ่มเทคโนโลยี|น่าจะ|คาดว่า|ทำนาย|แนวโน้มว่า|ส่งผลให้ราคา/,
    );
  });

  it('anchors each day so a calendar cell can link straight to it', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(container.querySelector('#\\32 026-12-15')).not.toBeNull();
    expect(container.querySelector('[data-testid="market-events-day-2026-12-15"]')?.id)
      .toBe('2026-12-15');
  });

  it('drops days that have already gone by', () => {
    render('2026-12-12T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-day-2026-12-10"]')).toBeNull();
    expect(container.querySelector('[data-testid="market-events-day-2026-12-15"]')).not.toBeNull();
  });

  it('says the calendar has run out rather than rendering an empty frame', () => {
    render('2027-03-01T04:00:00.000Z');
    expect(container.querySelector('[data-testid="market-events-feed-empty"]')?.textContent)
      .toContain('ไม่มีรายการที่ยังมาไม่ถึง');
  });

  it('renders no undefined, null or NaN', () => {
    render('2026-12-10T04:00:00.000Z');
    expect(text()).not.toMatch(/undefined|null|NaN/);
  });

  it('says none of the words the product does not say', () => {
    render('2026-12-10T04:00:00.000Z');
    for (const phrase of [...CARD_MUST_NOT_SAY, ...NEVER_SAY]) {
      expect(text(), `the feed must not say "${phrase}"`).not.toContain(phrase);
    }
  });
});
