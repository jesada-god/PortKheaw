import { describe, expect, it } from 'vitest';
import { buildMarketEventsCardView, NEXT_EVENTS_COUNT } from './card-view';
import type { MarketEvent } from './types';

function event(over: Partial<MarketEvent> & Pick<MarketEvent, 'id' | 'at'>): MarketEvent {
  return {
    kind: 'CPI',
    titleTh: 'เงินเฟ้อผู้บริโภค (CPI)',
    shortTh: 'CPI',
    importance: 'high',
    source: 'BLS',
    referencePeriod: '2026-11',
    etDisplay: '08:30 ET',
    ...over,
  };
}

describe('the next releases, for the Home list', () => {
  const events = [
    event({ id: 'past', at: '2026-12-23T13:30:00.000Z' }),
    event({ id: 'today', at: '2026-12-24T13:30:00.000Z', kind: 'JOBLESS_CLAIMS', titleTh: 'ยอดขอรับสวัสดิการว่างงาน', shortTh: 'ว่างงาน', importance: 'low' }),
    event({ id: 'tomorrow', at: '2026-12-25T13:30:00.000Z' }),
    event({ id: 'later', at: '2026-12-31T13:30:00.000Z' }),
    event({ id: 'beyond', at: '2027-01-08T13:30:00.000Z' }),
  ];
  const view = buildMarketEventsCardView({ now: '2026-12-24T05:00:00.000Z', events })!;

  it('lists the next three from now, soonest first, and nothing already past', () => {
    expect(NEXT_EVENTS_COUNT).toBe(3);
    expect(view.next.map((item) => item.id)).toEqual(['today', 'tomorrow', 'later']);
  });

  it('dates them in Thai, in Bangkok time', () => {
    const [today, tomorrow, later] = view.next;
    expect(today.dayLabelTh).toBe('วันนี้');
    expect(today.isToday).toBe(true);
    expect(today.timeLabelTh).toBe('20:30 น.');
    expect(tomorrow.dayLabelTh).toBe('พรุ่งนี้');
    expect(later.dayLabelTh).toMatch(/31 ธ\.ค\./);
    expect(later.isToday).toBe(false);
  });

  it('names jobless claims by who is counted', () => {
    expect(view.next[0].nameTh).toBe('ผู้ขอสวัสดิการว่างงาน');
    expect(view.next[0].importanceTh).toBe('ติดตามได้');
    expect(view.next[1].nameTh).toBe('เงินเฟ้อผู้บริโภค (CPI)');
  });

  it('is empty, not invented, past the end of the calendar', () => {
    const empty = buildMarketEventsCardView({ now: '2027-02-01T00:00:00.000Z', events })!;
    expect(empty.next).toEqual([]);
  });
});
