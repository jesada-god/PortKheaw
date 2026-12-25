import { describe, expect, it } from 'vitest';
import dictionary from './en.json';
import { createTranslator, hasThai, needsTranslation, translateFormats } from './translate';

const entries = Object.entries(dictionary as Record<string, string>);
const translate = createTranslator(dictionary as Record<string, string>);
const custom = createTranslator({
  บันทึก: 'Save',
  'ลบพอร์ต “{0}” แล้ว': 'Deleted portfolio “{0}”',
  'กำไร {0} จาก {1}': 'Profit {0} from {1}',
  'กำไร {0}': 'Gain {0}',
  หุ้น: 'stocks',
  'ข้อมูลล่าสุดวันนี้': 'The latest data today',
  'กรุณาลองใหม่อีกครั้ง': 'Please try once more',
  ลบ: 'Delete',
});

describe('the English dictionary', () => {
  it('keeps every placeholder of the Thai it replaces', () => {
    const names = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
    expect(entries.filter(([thai, english]) => names(thai).join() !== names(english).join())).toEqual([]);
  });

  it('is keyed by whitespace-normalised Thai', () => {
    expect(entries.filter(([thai]) => !hasThai(thai) || thai !== thai.replace(/\s+/g, ' ').trim())).toEqual([]);
  });

  it('gives back exactly what it says for every fixed phrase', () => {
    const wrong = entries.filter(([thai, english]) => !thai.includes('{') && translate(thai) !== english);
    expect(wrong).toEqual([]);
  });
});

describe('translate', () => {
  it('leaves text without Thai alone', () => {
    expect(needsTranslation('AAPL $180.20')).toBe(false);
    expect(needsTranslation('฿1,200')).toBe(false);
    expect(custom('AAPL  $180')).toBe('AAPL  $180');
  });

  it('keeps the space around the text', () => {
    expect(custom(' บันทึก ')).toBe(' Save ');
  });

  it('prefers the more specific pattern and translates what it captured', () => {
    expect(custom('กำไร 5% จาก หุ้น')).toBe('Profit 5% from stocks');
  });

  it('keeps a name the reader typed in Thai', () => {
    expect(custom('ลบพอร์ต “เกษียณ” แล้ว')).toBe('Deleted portfolio “เกษียณ”');
  });

  it('returns prose it does not know untouched, not half translated', () => {
    const headline = 'กำไร ของบริษัทรถยนต์ไฟฟ้ารายใหญ่ลดลงหนักสุดในรอบหลายปี ท่ามกลางการแข่งขันจากจีน';
    expect(custom(headline)).toBe(headline);
  });

  it('puts a full stop between sentences Thai separated with a space', () => {
    expect(custom('ข้อมูลล่าสุดวันนี้ กรุณาลองใหม่อีกครั้ง')).toBe('The latest data today. Please try once more');
  });

  it('translates each fact around a middle dot by itself', () => {
    expect(custom('พอร์ตลูกสาว · บันทึก')).toBe('พอร์ตลูกสาว · Save');
  });
});

describe('real interface text', () => {
  it.each([
    ['3 ธ.ค. 2569 1 รายการ: ติดตามได้', '3 Dec 2026, 1 event: Worth following'],
    ['10 ธ.ค. 2569 3 รายการ: สำคัญมาก, ติดตามได้', '10 Dec 2026, 3 events: High importance, Worth following'],
    ['พอร์ตหุ้นและ ETF 10 พอร์ต', 'Stock and ETF portfolios: 10'],
    ['แพ็กเกจและราคา | PortKheaw', 'Plans and pricing | PortKheaw'],
    ['ราคาหุ้นจะไม่ขยับในวันหยุด ไม่ใช่ระบบเสีย · เปิดอีกครั้งวันจันทร์ที่ 28 ธ.ค. เวลา 21:30 น. ตามเวลาไทย',
      "Stock prices don't move on a holiday. Nothing is broken · Opens again Monday 28 Dec at 21:30 Thai time"],
    ['จะปิดวันศุกร์ที่ 25 ธ.ค. เวลา 01:00 น. ตามเวลาไทย เร็วกว่าปกติ 3 ชั่วโมง',
      'Closes Friday 25 Dec at 01:00 Thai time, 3 hours earlier than usual'],
    ['ไตรมาส 3/2569', 'Q3/2026'],
    ['ผลประกอบการครั้งถัดไปในอีก 41 วัน (4 ก.พ. 2570) (คาดการณ์)', 'Next earnings in 41 days (4 Feb 2027) (estimated)'],
  ])('%s', (thai, english) => {
    expect(translate(thai)).toBe(english);
  });
});

describe('translateFormats', () => {
  it.each([
    ['25 ธ.ค. 2569', '25 Dec 2026'],
    ['25 ธันวาคม พ.ศ. 2569', '25 December 2026'],
    ['25 ธ.ค. 69', '25 Dec 2026'],
    ['25 ธ.ค. 14:30', '25 Dec 14:30'],
    ['25 ธ.ค. 2569 เวลา 14:30 น.', '25 Dec 2026 14:30'],
    ['25 ธ.ค. 2026', '25 Dec 2026'],
    ['ธ.ค. 2569', 'Dec 2026'],
    ['วันศุกร์ที่ 25 ธันวาคม 2569', 'Friday 25 December 2026'],
    ['ศ. 25 ธ.ค.', 'Fri 25 Dec'],
    ['25/12/2569', '25/12/2026'],
    ['$3.45 ล้านล้าน', '$3.45T'],
    ['12.5 พันล้าน', '12.5B'],
    ['1.25 หมื่นล้าน', '12.5B'],
    ['3 แสนล้าน', '300B'],
    ['850 ล้าน', '850M'],
  ])('%s -> %s', (thai, english) => {
    expect(translateFormats(thai)).toBe(english);
  });

  it('does not read a price as a year', () => {
    expect(translateFormats('2,569.10')).toBe('2,569.10');
    expect(translateFormats('$2569')).toBe('$2569');
  });
});
