import { describe, expect, it } from 'vitest';
import { assumptionRows, comparedToPrice, reasonText } from './presentation';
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

it('lists only the assumptions that were used', () => {
  const labels = assumptionRows({
    category: 'financial', riskFree: 0.0502, beta: 1.1, costOfEquity: 0.105, terminalGrowth: 0.03, growthStart: 0.08, growth3: null, growth5: null,
    netMargin: 0.3, normalEps: 20, shares: 1, cash: null, debt: null, revenue: 1, roe: 0.16, payout: 0.3, bookPerShare: 130,
  }, price).map((row) => row.label);
  expect(labels).toContain('ผลตอบแทนต่อทุน (ROE) ปกติ');
  expect(labels).not.toContain('อัตราคิดลด (WACC)');
  expect(labels).not.toContain('รายได้โตเริ่มต้น');
});
