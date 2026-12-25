import { describe, expect, it } from 'vitest';
import dictionary from '@/src/i18n/en.json';
import { createTranslator } from '@/src/i18n/translate';
import { assumptionRows, comparedToBand, comparedToPrice, outlookText, reasonText, roughNotes, roundedEstimate } from './presentation';
import type { Reason } from './types';

const price = (value: number) => `${value.toFixed(2)} USD`;
const text = (reason: Reason) => reasonText(reason, price);

describe('why', () => {
  it('says each reason in one short sentence with its own numbers', () => {
    expect(text({ id: 'dcf', growth: 0.12, value: 150 })).toBe('ถ้ารายได้โตปีละ 12% แล้วค่อยๆ ช้าลง เงินสดที่ทำได้คิดเป็น 150.00 USD ต่อหุ้น');
    expect(text({ id: 'own-pe', multiple: 24.3, now: 31 })).toBe('5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว 24.3 เท่าของกำไร ตอนนี้อยู่ที่ 31.0 เท่า');
    expect(text({ id: 'reverse-dcf', implied: 0.18, past: 0.12, years: 5 })).toBe('ราคานี้ต้องโตปีละ 18% แต่ 5 ปีที่ผ่านมาโตปีละ 12%');
  });
  it('does not call a shrinking business growing', () => {
    expect(text({ id: 'dcf', growth: -0.05, value: 10 })).toContain('รายได้ลดปีละ 5%');
    expect(text({ id: 'reverse-dcf', implied: -0.02, past: 0.08, years: 3 })).toBe('ราคานี้เผื่อไว้ว่ารายได้ลดปีละ 2% แต่ 3 ปีที่ผ่านมาโตปีละ 8%');
  });
  it('never says a company compared on sales has no profit', () => {
    expect(text({ id: 'sector-ev-sales', multiple: 2, count: 8 })).toBe('หุ้นธุรกิจใกล้กัน 8 ตัว มีมูลค่ารวมหนี้ราว 2.0 เท่าของยอดขาย');
  });
  it('leaves out a current multiple that does not exist', () => {
    expect(text({ id: 'own-pe', multiple: 24.3, now: null })).not.toContain('ตอนนี้');
  });
});

describe('compared with the price', () => {
  it('says above, below or about the same', () => {
    expect(comparedToPrice(120, 100)).toEqual({ text: 'สูงกว่าราคาตอนนี้ 20%', direction: 'up' });
    expect(comparedToPrice(92.5, 100)).toEqual({ text: 'ต่ำกว่าราคาตอนนี้ 7.5%', direction: 'down' });
    expect(comparedToPrice(100.2, 100)?.direction).toBe('flat');
    expect(comparedToPrice(100, null)).toBeNull();
  });
});

it('gives at most two notes on a rough figure, the most telling first', () => {
  expect(roughNotes(['stand-in', 'wide', 'far'], [5, 40, 12], price)).toEqual([
    'ตัวเลขนี้ห่างจากราคาตลาดมาก ไม่ควรใช้อ้างอิง', 'แต่ละวิธีให้ผลต่างกันมาก ตั้งแต่ 5.00 USD ถึง 40.00 USD',
  ]);
  expect(roughNotes([], [5], price)).toEqual([]);
});

it('lists only the assumptions that were used', () => {
  const labels = assumptionRows({
    category: 'financial', riskFree: 0.0502, beta: 1.1, costOfEquity: 0.105, terminalGrowth: 0.03, growthStart: 0.08, growth3: null, growth5: null,
    netMargin: 0.3, normalEps: 20, shares: 1, cash: null, debt: null, revenue: 1, roe: 0.16, payout: 0.3, bookPerShare: 130,
  }, price).map((row) => row.label);
  expect(labels).toContain('ผลตอบแทนต่อทุน (ROE) ปกติ');
  expect(labels).not.toContain('อัตราคิดลด (WACC)');
  expect(labels).not.toContain('รายได้โตเริ่มต้น');
});

describe('the range', () => {
  it('says where the price stands', () => {
    const band = { low: 80, high: 125 };
    expect(comparedToBand(band, 100)).toEqual({ text: 'ราคาตอนนี้อยู่ในช่วงนี้', direction: 'flat' });
    expect(comparedToBand(band, 60)).toEqual({ text: 'ราคาตอนนี้ต่ำกว่าช่วงนี้ 25%', direction: 'up' });
    expect(comparedToBand(band, 150)).toEqual({ text: 'ราคาตอนนี้สูงกว่าช่วงนี้ 20%', direction: 'down' });
    expect(comparedToBand(band, null)).toBeNull();
  });
  it('is rounded to three figures in the money shown', () => {
    expect(roundedEstimate(247.32, 1)).toEqual({ value: 247, digits: 0 });
    expect(roundedEstimate(12.345, 1)).toEqual({ value: 12.3, digits: 1 });
    expect(roundedEstimate(100, 32.51).value * 32.51).toBeCloseTo(3250, 6);
  });
});

describe('what analysts expect', () => {
  it('is set against the price, and a loss has no multiple', () => {
    expect(outlookText(5, 100, price)).toBe('นักวิเคราะห์คาดกำไรปีงบหน้า 5.00 USD ต่อหุ้น ราคาตอนนี้คิดเป็น 20.0 เท่าของกำไรนั้น');
    expect(outlookText(5, null, price)).not.toContain('เท่า');
    expect(outlookText(-1, 100, price)).toBe('นักวิเคราะห์คาดว่าปีงบหน้ายังขาดทุน');
  });
  it('does not set growth like the past against it', () => {
    expect(text({ id: 'reverse-dcf', implied: 0.1, past: 0.12, years: 5 })).toBe('ราคานี้ต้องโตปีละ 10% ใกล้กับ 5 ปีที่ผ่านมาซึ่งโตปีละ 12%');
  });
  it('reads whole in English', () => {
    const english = createTranslator(dictionary as Record<string, string>);
    for (const line of [
      outlookText(5, 100, price), outlookText(5, null, price), outlookText(-1, 1, price), text({ id: 'reverse-dcf', implied: 0.1, past: 0.12, years: 5 }),
      comparedToBand({ low: 80, high: 125 }, 60)!.text, comparedToBand({ low: 80, high: 125 }, 150)!.text, 'ค่ากลาง 247 USD',
      text({ id: 'own-ev-ebitda', multiple: 12, now: 14 }), text({ id: 'sector-ev-ebitda', multiple: 12, count: 8 }),
    ]) expect(english(line), english(line)).not.toMatch(/[ก-๙]/);
  });
});
