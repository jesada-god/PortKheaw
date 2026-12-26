import { describe, expect, it } from 'vitest';
import dictionary from '@/src/i18n/en.json';
import { createTranslator } from '@/src/i18n/translate';
import { assumptionRows, comparedToBand, comparedToPrice, goingRateText, groupGapText, outlookText, qualityRows, reasonText, roughNotes, roundedEstimate, takeaway } from './presentation';
import type { Quality, Reason } from './types';

const price = (value: number) => `${value.toFixed(2)} USD`;
const text = (reason: Reason) => reasonText(reason, price);
const quality: Quality = {
  kind: 'chip', companies: 23, gap: 0.4,
  items: [{ id: 'roic', value: 0.31, middle: 0.12, place: 'high' }, { id: 'margin', value: 0.05, middle: 0.18, place: 'low' }, { id: 'debt', value: -0.4, middle: 1.2, place: 'low' }],
};

describe('why', () => {
  it('says each reason in one short sentence with its own numbers', () => {
    expect(text({ id: 'dcf', growth: 0.12, value: 150 })).toBe('ถ้ารายได้โตปีละ 12% แล้วค่อยๆ ช้าลง เงินสดที่ทำได้คิดเป็น 150.00 USD ต่อหุ้น');
    expect(text({ id: 'own-pe', multiple: 24.3, now: 31 })).toBe('5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว 24.3 เท่าของกำไร ตอนนี้อยู่ที่ 31.0 เท่า');
    expect(text({ id: 'reverse-dcf', implied: 0.18, past: 0.12, years: 5 })).toBe('ราคานี้คาดว่ารายได้จะโตปีละ 18% แต่ 5 ปีที่ผ่านมาโตปีละ 12%');
  });
  it('does not call a shrinking business growing', () => {
    expect(text({ id: 'dcf', growth: -0.05, value: 10 })).toContain('รายได้ลดปีละ 5%');
    expect(text({ id: 'reverse-dcf', implied: -0.02, past: 0.08, years: 3 })).toBe('ราคานี้คาดว่ารายได้จะลดปีละ 2% แต่ 3 ปีที่ผ่านมาโตปีละ 8%');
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
    expect(comparedToPrice(120, 100)).toBe('สูงกว่าราคาตอนนี้ 20%');
    expect(comparedToPrice(92.5, 100)).toBe('ต่ำกว่าราคาตอนนี้ 7.5%');
    expect(comparedToPrice(100.2, 100)).toBe('ใกล้เคียงราคาตอนนี้');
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
    expect(comparedToBand(band, 100)).toBe('ราคาตอนนี้อยู่ในช่วงนี้');
    expect(comparedToBand(band, 60)).toBe('ราคาตอนนี้ต่ำกว่าช่วงนี้ 25%');
    expect(comparedToBand(band, 150)).toBe('ราคาตอนนี้สูงกว่าช่วงนี้ 20%');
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
    expect(text({ id: 'reverse-dcf', implied: 0.1, past: 0.12, years: 5 })).toBe('ราคานี้คาดว่ารายได้จะโตปีละ 10% ใกล้กับ 5 ปีที่ผ่านมาซึ่งโตปีละ 12%');
  });
  it('reads whole in English', () => {
    const english = createTranslator(dictionary as Record<string, string>);
    for (const line of [
      outlookText(5, 100, price), outlookText(5, null, price), outlookText(-1, 1, price), text({ id: 'reverse-dcf', implied: 0.1, past: 0.12, years: 5 }),
      comparedToBand({ low: 80, high: 125 }, 60)!, comparedToBand({ low: 80, high: 125 }, 150)!,
      goingRateText({ value: 209, usual: 0.9 }, 345, price), goingRateText({ value: 209, usual: 0 }, 150, price), goingRateText({ value: 100, usual: -0.2 }, 101, price), goingRateText({ value: 100, usual: 0.1 }, null, price), groupGapText(quality)!, groupGapText({ ...quality, gap: -0.3 })!,
      ...qualityRows(quality).flatMap((row) => [row.label, row.note]), 'เงินสดมากกว่าหนี้', 'คุณภาพธุรกิจ', 'เทียบกับกลุ่มเดียวกัน 23 บริษัท ไม่ได้ใช้คำนวณช่วงราคา',
      ...roughNotes(['all-methods'], [1], price), ...roughNotes(['all-methods', 'few-main'], [1], price), 'ค่ากลาง 247 USD',
      ...[[0.2, 0.05], [-0.02, 0.08], [0.2, -0.05], [-0.02, -0.1], [0, 0.08], [0, 0.01]].map(([implied, past]) => text({ id: 'reverse-dcf', implied: implied!, past: past!, years: 5 })),
      ...[0.3, 0.01].map((implied) => takeaway([{ id: 'reverse-dcf', implied, past: 0.1, years: 5 }])!),
      ...roughNotes(['all-methods'], [1], price), ...roughNotes(['all-methods', 'few-main'], [1], price),
      'ย้อนดู 41 ครั้ง ราคาในอีก 1 ปีอยู่ในช่วง 11 ครั้ง สูงกว่าช่วง 30 ครั้ง ต่ำกว่าช่วง 0 ครั้ง', 'โตเท่านี้ 5 ปี แล้วค่อยๆ ช้าลงจนครบ 10 ปี',
      text({ id: 'own-ev-ebitda', multiple: 12, now: 14 }), text({ id: 'sector-ev-ebitda', multiple: 12, count: 8 }),
    ]) expect(english(line), english(line)).not.toMatch(/[ก-๙]/);
  });
});

it('sums up the growth the price expects, and stays out when it is like the past', () => {
  const expects = (implied: number, past = 0.1) => [{ id: 'reverse-dcf' as const, implied, past, years: 5 }];
  expect(takeaway(expects(0.23))).toBe('ราคานี้คาดให้ธุรกิจโตเร็วกว่าที่ผ่านมา');
  expect(takeaway(expects(0.02))).toBe('ราคานี้คาดให้ธุรกิจโตช้ากว่าที่ผ่านมา');
  expect(takeaway(expects(0.12))).toBeNull();
  expect(takeaway([])).toBeNull();
});

it('tells a method that missed from one that could not be used', () => {
  expect(roughNotes(['all-methods'], [1], price)).toEqual(['ผลจากวิธีหลักห่างจากราคาราว 2 เท่าขึ้นไป จึงให้ทุกวิธีช่วยกันประเมิน']);
  expect(roughNotes(['all-methods', 'few-main'], [1], price)).toEqual(['ข้อมูลไม่พอสำหรับวิธีหลักของธุรกิจแบบนี้ จึงใช้ค่ากลางของทุกวิธี']);
});

describe('beside others of its kind', () => {
  it('says the figure, the group\'s, and where it stands', () => {
    expect(qualityRows(quality)).toEqual([
      { label: 'กำไรต่อเงินที่ลงทุนในธุรกิจ', value: '31%', note: 'สูงกว่ากลุ่ม · กลุ่มอยู่ที่ 12%' },
      { label: 'กำไรสุทธิต่อยอดขาย', value: '5%', note: 'ต่ำกว่ากลุ่ม · กลุ่มอยู่ที่ 18%' },
      { label: 'หนี้สุทธิต่อกำไรก่อนหักค่าเสื่อม', value: 'เงินสดมากกว่าหนี้', note: 'หนี้น้อยกว่ากลุ่ม · กลุ่มอยู่ที่ 1.2 เท่า' },
    ]);
  });
  it('sets the share against businesses with like figures, now and usually', () => {
    expect(goingRateText({ value: 200, usual: 0.9 }, 330, price)).toBe('ธุรกิจที่โต ทำกำไร และมีหนี้ใกล้กัน ตลาดให้ราคาราว 200.00 USD ต่อหุ้น ตอนนี้หุ้นนี้แพงกว่า 65% ปกติแพงกว่า 90%');
  });
  it('speaks of the whole group only when it stands well apart', () => {
    expect(groupGapText(quality)).toBe('หุ้นกลุ่มชิปโดยรวม ราคาสูงกว่าที่ประเมินราว 40%');
    expect(groupGapText({ ...quality, gap: 0.1 })).toBeNull();
  });
});
