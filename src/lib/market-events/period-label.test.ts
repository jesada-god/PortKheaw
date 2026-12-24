import { describe, expect, it } from 'vitest';
import { MARKET_EVENTS } from './calendar';
import { periodLabelTh } from './period-label';

describe('periodLabelTh', () => {
  it.each([
    ['November 2026', 'พ.ย.'],
    ['Q3 2026 third', 'ไตรมาส 3 ครั้งที่ 3'],
    ['week ending Dec 19, 2026', 'สัปดาห์ถึง 19 ธ.ค.'],
    ['Dec 8-9 meeting', 'ประชุม 8-9 ธ.ค.'],
    ['weekly', 'รายสัปดาห์'],
    ['อะไรก็ตาม', 'อะไรก็ตาม'],
  ])('%s', (from, to) => expect(periodLabelTh(from)).toBe(to));

  it('leaves no English in any period the calendar ships', () => {
    for (const event of MARKET_EVENTS) expect(periodLabelTh(event.referencePeriod)).not.toMatch(/[A-Za-z]/);
  });
});
