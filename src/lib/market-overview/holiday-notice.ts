import { isTradingDate, unscheduledClosureReason } from '@/src/lib/market-data/market-session';
import { REGULAR_SESSION_OPEN_MINUTE, zonedLocalToUtc, zonedParts } from '@/src/lib/market-data/session';
import {
  isUsMarketEarlyClose, usMarketHolidayId, usSessionCloseMinute, US_MARKET_TIMEZONE, type UsMarketHolidayId,
} from '@/src/lib/market-data/us-market-calendar';

/**
 * WHY THE US MARKET IS SHUT ON A DAY A READER EXPECTS IT TO BE OPEN.
 *
 * Shown on a holiday, from the last close before it, and on a half day. An
 * ordinary day or weekend has nothing to explain and gets no notice.
 *
 * Days are named by date, never "วันนี้": when it is Christmas night in New
 * York it is already the 26th in Bangkok.
 */
export interface HolidayNotice {
  title: string;
  /** What the day is, for a reader who does not know American holidays. */
  about: string | null;
  detail: string;
}

const HOLIDAYS: Readonly<Record<UsMarketHolidayId, { name: string; about: string | null; monthDay?: string }>> = {
  'new-year': { name: 'วันขึ้นปีใหม่', about: null, monthDay: '01-01' },
  mlk: { name: 'วันมาร์ติน ลูเธอร์ คิง', about: 'วันรำลึกถึงผู้นำการเรียกร้องสิทธิเท่าเทียมของคนผิวดำในสหรัฐฯ' },
  presidents: { name: 'วันประธานาธิบดี', about: 'วันรำลึกถึงจอร์จ วอชิงตัน ประธานาธิบดีคนแรกของสหรัฐฯ' },
  'good-friday': { name: 'วันศุกร์ประเสริฐ', about: 'วันรำลึกการสิ้นพระชนม์ของพระเยซู ก่อนวันอีสเตอร์' },
  memorial: { name: 'วันทหารผ่านศึกผู้ล่วงลับ', about: 'Memorial Day วันรำลึกถึงทหารสหรัฐฯ ที่เสียชีวิตในหน้าที่' },
  juneteenth: { name: 'วันจูนทีนท์', about: 'Juneteenth วันรำลึกการเลิกทาสในสหรัฐฯ', monthDay: '06-19' },
  independence: { name: 'วันชาติสหรัฐฯ', about: 'วันประกาศอิสรภาพ 4 กรกฎาคม', monthDay: '07-04' },
  labor: { name: 'วันแรงงานสหรัฐฯ', about: 'ตรงกับวันจันทร์แรกของเดือนกันยายน ไม่ใช่ 1 พฤษภาคมแบบไทย' },
  thanksgiving: { name: 'วันขอบคุณพระเจ้า', about: 'Thanksgiving วันรวมญาติครั้งใหญ่ของชาวอเมริกัน' },
  christmas: { name: 'วันคริสต์มาส', about: null, monthDay: '12-25' },
};

const DAY = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
const BANGKOK = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'short' });
const CLOCK = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const dayText = (date: string) => DAY.format(new Date(`${date}T12:00:00Z`));
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** An exchange-local minute, as a day and time in Thailand. */
function thaiTime(date: string, minute: number): string | null {
  const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`;
  const instant = zonedLocalToUtc(`${date}T${clock}`, US_MARKET_TIMEZONE);
  if (!instant) return null;
  const at = new Date(instant);
  return `${BANGKOK.format(at)} เวลา ${CLOCK.format(at)} น. ตามเวลาไทย`;
}

/** Why the exchange is shut on this weekday; null when it is not. */
function closure(date: string): { name: string; about: string | null } | null {
  const id = usMarketHolidayId(date);
  if (id) {
    const { name, about, monthDay } = HOLIDAYS[id];
    return { name: monthDay && !date.endsWith(monthDay) ? `${name} (หยุดชดเชย)` : name, about };
  }
  const reason = unscheduledClosureReason(date);
  if (!reason) return null;
  return { name: reason.startsWith('National Day of Mourning') ? 'วันไว้อาลัยแห่งชาติของสหรัฐฯ' : 'เหตุพิเศษที่ตลาดประกาศ', about: null };
}

function nextTradingDate(date: string): string | null {
  for (let step = 1; step <= 14; step += 1) {
    const candidate = addDays(date, step);
    if (isTradingDate(candidate)) return candidate;
  }
  return null;
}

function halfDayReason(date: string): string {
  if (date.endsWith('12-24')) return 'วันก่อนคริสต์มาส';
  if (date.endsWith('07-03')) return 'วันก่อนวันชาติสหรัฐฯ';
  return 'วันถัดจากวันขอบคุณพระเจ้า';
}

export function usHolidayNotice(now: string): HolidayNotice | null {
  const instant = new Date(now);
  if (Number.isNaN(instant.valueOf())) return null;
  const parts = zonedParts(instant, US_MARKET_TIMEZONE);
  const today = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  const minute = parts.hour * 60 + parts.minute;
  const trading = isTradingDate(today);
  const over = !trading || minute >= usSessionCloseMinute(today);

  let day = today;
  if (over && !closure(today)) {
    // The next weekday: a Monday holiday is what a reader meets on Sunday evening too.
    do day = addDays(day, 1); while (isWeekend(day));
  }
  const shut = closure(day);
  if (shut) {
    const next = nextTradingDate(day);
    const opens = next && thaiTime(next, REGULAR_SESSION_OPEN_MINUTE);
    return {
      title: `ตลาดหุ้นสหรัฐฯ หยุด${dayText(day)} เนื่องใน${shut.name}`,
      about: shut.about,
      detail: `ราคาหุ้นจะไม่ขยับในวันหยุด ไม่ใช่ระบบเสีย${opens ? ` · เปิดอีกครั้ง${opens}` : ''}`,
    };
  }
  if (trading && isUsMarketEarlyClose(today)) {
    const closes = thaiTime(today, usSessionCloseMinute(today));
    return {
      title: `ตลาดหุ้นสหรัฐฯ ${over ? 'ปิดเร็วไปแล้ว' : 'ปิดเร็วกว่าปกติ'} เพราะเป็น${halfDayReason(today)}`,
      about: null,
      detail: `${over ? 'ปิดเมื่อ' : 'จะปิด'}${closes} เร็วกว่าปกติ 3 ชั่วโมง`,
    };
  }
  return null;
}
