import type { MethodId } from './config';
import type { Assumptions, Reason, UnavailableReason } from './types';

/** Every Thai sentence of the fair-value card. Fixed templates with real numbers. */

export type FormatPrice = (value: number) => string;

const percent = (value: number) => {
  const points = Math.abs(value * 100);
  return `${points < 10 && Math.round(points * 10) % 10 !== 0 ? points.toFixed(1) : Math.round(points)}%`;
};
const signedPercent = (value: number) => `${value < 0 ? '-' : ''}${percent(value)}`;
const times = (value: number) => `${value.toFixed(1)} เท่า`;
/** "โตปีละ 5%" or "ลดปีละ 5%": a shrinking business is not described as growing by a minus. */
const pace = (value: number) => Math.abs(value) < 0.0005 ? 'ไม่โต' : `${value > 0 ? 'โต' : 'ลด'}ปีละ ${percent(value)}`;
const nowAt = (now: number | null) => now === null || now > 200 ? '' : ` ตอนนี้อยู่ที่ ${times(now)}`;

export function reasonText(reason: Reason, price: FormatPrice): string {
  switch (reason.id) {
    case 'dcf': return `ถ้ารายได้${pace(reason.growth)} แล้วค่อยๆ ช้าลง เงินสดที่ทำได้คิดเป็น ${price(reason.value)} ต่อหุ้น`;
    case 'own-pe': return `5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของกำไร${nowAt(reason.now)}`;
    case 'sector-pe': return `หุ้นธุรกิจใกล้กัน ${reason.count} ตัว ซื้อขายกันราว ${times(reason.multiple)}ของกำไร`;
    case 'own-paffo': return `5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของเงินสดจากค่าเช่า${nowAt(reason.now)}`;
    case 'sector-paffo': return `กองอสังหาฯ ${reason.count} กอง ซื้อขายกันราว ${times(reason.multiple)}ของเงินสดจากค่าเช่า`;
    case 'sector-ev-sales': return `ยังไม่มีกำไร เลยเทียบกับธุรกิจใกล้กัน ${reason.count} ตัว ที่ราว ${times(reason.multiple)}ของยอดขาย`;
    case 'residual-income': return `ทุนของผู้ถือหุ้นทำกำไรได้ปีละ ${percent(reason.roe)} เทียบกับที่ควรได้ ${percent(reason.required)}`;
    case 'reverse-dcf': return `ราคานี้${reason.implied > 0 ? 'ต้อง' : 'เผื่อไว้ว่ารายได้'}${pace(reason.implied)} แต่ ${reason.years} ปีที่ผ่านมา${pace(reason.past)}`;
  }
}

/** "สูงกว่าราคาตอนนี้ 12%", measured against the price in the page header. */
export function comparedToPrice(value: number, price: number | null): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (price === null || !(price > 0)) return null;
  const gap = value / price - 1;
  if (Math.abs(gap) < 0.005) return { text: 'ใกล้เคียงราคาตอนนี้', direction: 'flat' };
  return { text: `${gap > 0 ? 'สูง' : 'ต่ำ'}กว่าราคาตอนนี้ ${percent(gap)}`, direction: gap > 0 ? 'up' : 'down' };
}

export const UNAVAILABLE_TEXT: Record<UnavailableReason, string> = {
  pending: 'เพิ่งส่งเข้าคิวคำนวณ ลองกลับมาดูใหม่ภายหลัง',
  fund: 'เป็นกองทุนที่ถือหุ้นหลายตัว ไม่มีงบของตัวเองให้ประเมิน',
  'foreign-currency': 'งบไม่ได้เป็นเงินดอลลาร์สหรัฐ จึงเทียบกับราคาหุ้นตรงๆ ไม่ได้',
  'foreign-filer': 'เป็นบริษัทต่างประเทศ จำนวนหุ้นในงบอาจไม่ตรงกับหุ้นที่ซื้อขายในสหรัฐ',
  'no-statements': 'ไม่พบงบการเงินที่ใช้ประเมินได้',
  'old-statements': 'งบล่าสุดที่มีเก่าเกินไป',
  'no-price': 'ไม่มีราคาล่าสุดให้เทียบ',
  losses: 'บริษัทยังขาดทุน และข้อมูลไม่พอให้ประเมินด้วยวิธีอื่น',
  'not-enough-data': 'ข้อมูลในงบไม่พอ ต้องคำนวณได้อย่างน้อย 2 วิธี',
  'methods-disagree': 'แต่ละวิธีให้ผลต่างกันเกิน 2 เท่า จึงไม่แสดงตัวเลข',
};

export const METHOD_NAME: Record<MethodId, string> = {
  dcf: 'เงินสดที่ธุรกิจจะทำได้ (DCF 10 ปี)',
  'own-pe': 'P/E ของหุ้นนี้ย้อนหลัง 5 ปี',
  'sector-pe': 'P/E ของธุรกิจใกล้กัน',
  'residual-income': 'กำไรส่วนเกินจากทุน (Residual Income)',
  'own-paffo': 'P/AFFO ของหุ้นนี้ย้อนหลัง 5 ปี',
  'sector-paffo': 'P/AFFO ของกองอสังหาฯ',
  'sector-ev-sales': 'EV/Sales ของธุรกิจใกล้กัน',
};

const CATEGORY_NAME: Record<Assumptions['category'], string> = {
  'fast-growth': 'โตเร็วและมีกำไร',
  steady: 'มั่นคง',
  cyclical: 'รายได้ขึ้นลงแรง',
  financial: 'การเงิน',
  reit: 'กองอสังหาริมทรัพย์',
  'unprofitable-growth': 'โตเร็วแต่ยังขาดทุน',
};

/** The assumptions worth showing, in reading order. A figure that was not used is left out. */
export function assumptionRows(item: Assumptions, price: FormatPrice): Array<{ label: string; value: string }> {
  const rows: Array<[string, string | null]> = [
    ['ประเภทหุ้น', CATEGORY_NAME[item.category]],
    ['รายได้โตเริ่มต้น', item.wacc !== undefined && item.growthStart !== null ? `${signedPercent(item.growthStart)} ต่อปี` : null],
    ['โตเต็มที่ก่อนเริ่มช้าลง', item.fullGrowthYears === undefined ? null : item.fullGrowthYears === 0 ? 'ช้าลงตั้งแต่ปีแรก' : `${item.fullGrowthYears} ปี`],
    ['โตระยะยาวหลังปีที่ 10', item.wacc === undefined ? null : `${signedPercent(item.terminalGrowth)} ต่อปี`],
    ['เงินสดที่เหลือต่อรายได้', item.cashMargin === undefined ? null : signedPercent(item.cashMargin)],
    ['เงินสดที่เหลือต่อรายได้เมื่อโตเต็มที่', item.matureMargin === undefined || item.matureMargin === null ? null : signedPercent(item.matureMargin)],
    ['อัตราคิดลด (WACC)', item.wacc === undefined ? null : percent(item.wacc)],
    ['ผลตอบแทนที่ผู้ถือหุ้นควรได้', item.costOfEquity === null ? null : percent(item.costOfEquity)],
    ['Beta 5 ปีเทียบ SPY', item.beta === null ? null : item.beta.toFixed(2)],
    ['ดอกเบี้ยพันธบัตรสหรัฐ 10 ปี', `${(item.riskFree * 100).toFixed(2)}%`],
    ['กำไรต่อหุ้นปกติ', item.normalEps === null || item.category === 'reit' ? null : price(item.normalEps)],
    ['อัตรากำไรสุทธิปกติ', item.netMargin === null || item.category === 'reit' ? null : signedPercent(item.netMargin)],
    ['เงินสดจากค่าเช่าต่อหุ้น (AFFO)', item.affoPerShare === undefined ? null : price(item.affoPerShare)],
    ['มูลค่าทางบัญชีต่อหุ้น', item.bookPerShare === undefined ? null : price(item.bookPerShare)],
    ['ผลตอบแทนต่อทุน (ROE) ปกติ', item.roe === undefined ? null : signedPercent(item.roe)],
    ['ราคาตอนนี้ต้องโตปีละ', item.impliedGrowth === undefined ? null : signedPercent(item.impliedGrowth)],
  ];
  return rows.flatMap(([label, value]) => value === null ? [] : [{ label, value }]);
}
