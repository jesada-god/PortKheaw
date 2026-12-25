import { describe, expect, it } from 'vitest';
import { usHolidayNotice } from './holiday-notice';

const title = (now: string) => usHolidayNotice(now)?.title ?? null;

describe('usHolidayNotice', () => {
  it('names Christmas and says when trading resumes, in Thai time', () => {
    expect(usHolidayNotice('2026-12-25T14:40:00Z')).toEqual({
      title: 'ตลาดหุ้นสหรัฐฯ หยุดวันศุกร์ที่ 25 ธ.ค. เนื่องในวันคริสต์มาส',
      about: null,
      detail: 'ราคาหุ้นจะไม่ขยับในวันหยุด ไม่ใช่ระบบเสีย · เปิดอีกครั้งวันจันทร์ที่ 28 ธ.ค. เวลา 21:30 น. ตามเวลาไทย',
    });
  });

  it('uses the summer opening time when New York is on it', () => {
    expect(usHolidayNotice('2026-09-07T14:00:00Z')?.detail).toContain('วันอังคารที่ 8 ก.ย. เวลา 20:30 น.');
  });

  it('is there on the Thai morning of the holiday, from the close before it', () => {
    expect(title('2026-12-25T01:00:00Z')).toContain('วันคริสต์มาส');
    // Sunday evening in New York, Monday morning in Bangkok, before Martin Luther King Day.
    expect(title('2027-01-18T01:00:00Z')).toContain('วันมาร์ติน ลูเธอร์ คิง');
  });

  it('says a half day closes early, then that it has', () => {
    const before = usHolidayNotice('2026-12-24T15:00:00Z');
    expect(before?.title).toBe('ตลาดหุ้นสหรัฐฯ ปิดเร็วกว่าปกติ เพราะเป็นวันก่อนคริสต์มาส');
    expect(before?.detail).toBe('จะปิดวันศุกร์ที่ 25 ธ.ค. เวลา 01:00 น. ตามเวลาไทย เร็วกว่าปกติ 3 ชั่วโมง');
    expect(title('2026-11-27T19:00:00Z')).toBe('ตลาดหุ้นสหรัฐฯ ปิดเร็วไปแล้ว เพราะเป็นวันถัดจากวันขอบคุณพระเจ้า');
  });

  it('says when the day off is a substitute', () => {
    // 4 July 2026 is a Saturday.
    expect(title('2026-07-03T15:00:00Z')).toContain('วันศุกร์ที่ 3 ก.ค. เนื่องในวันชาติสหรัฐฯ (หยุดชดเชย)');
  });

  it('explains a closure no calendar could know', () => {
    expect(title('2025-01-09T15:00:00Z')).toContain('วันไว้อาลัยแห่งชาติของสหรัฐฯ');
  });

  it.each([
    ['an open market', '2026-12-28T15:00:00Z'],
    ['an ordinary evening', '2026-12-29T01:00:00Z'],
    ['an ordinary weekend', '2026-12-26T15:00:00Z'],
    ['the day before a holiday, while still trading', '2026-12-31T16:00:00Z'],
    ['a broken clock', 'nope'],
  ])('says nothing for %s', (_name, now) => {
    expect(usHolidayNotice(now)).toBeNull();
  });

  it.each([
    ['2027-01-01', 'วันขึ้นปีใหม่'], ['2027-02-15', 'วันประธานาธิบดี'], ['2027-03-26', 'วันศุกร์ประเสริฐ'],
    ['2027-05-31', 'วันทหารผ่านศึกผู้ล่วงลับ'], ['2026-06-19', 'วันจูนทีนท์'], ['2027-09-06', 'วันแรงงานสหรัฐฯ'],
    ['2026-11-26', 'วันขอบคุณพระเจ้า'],
  ])('%s is %s', (date, name) => {
    expect(title(`${date}T15:00:00Z`)).toMatch(new RegExp(`เนื่องใน${name}$`));
  });
});
