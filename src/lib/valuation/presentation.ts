import { BANGKOK_TIME_ZONE, formatBangkokDateTime, formatBangkokTimeOnly } from '@/src/lib/presentation/datetime';
import { VALUATION_CONFIG, type Category, type MethodId } from './config';
import type { ValuationWait } from './queue';
import type { ProfileId } from './recipes';
import type { Assumptions, Quality, QualityId, Reason, RoughReason, UnavailableReason } from './types';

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

const group = (reason: { count: number; broad?: boolean }) => reason.broad ? `หุ้นสหรัฐทุกธุรกิจ ${reason.count} ตัว` : `หุ้นธุรกิจใกล้กัน ${reason.count} ตัว`;

export function reasonText(reason: Reason, price: FormatPrice): string {
  switch (reason.id) {
    case 'dcf': return `ถ้ารายได้${pace(reason.growth)} แล้วค่อยๆ ช้าลง เงินสดที่ทำได้คิดเป็น ${price(reason.value)} ต่อหุ้น`;
    case 'own-pe': return `5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของกำไร${nowAt(reason.now)}`;
    case 'sector-pe': return `${group(reason)} ซื้อขายกันราว ${times(reason.multiple)}ของกำไร`;
    case 'own-paffo': return `5 ปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของเงินสดจากค่าเช่า${nowAt(reason.now)}`;
    case 'sector-paffo': return `กองอสังหาฯ ${reason.count} กอง ซื้อขายกันราว ${times(reason.multiple)}ของเงินสดจากค่าเช่า`;
    case 'sector-ev-sales': return `${group(reason)} มีมูลค่ารวมหนี้ราว ${times(reason.multiple)}ของยอดขาย`;
    case 'own-ps': return `หลายปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของยอดขาย${nowAt(reason.now)}`;
    case 'own-pb': return `หลายปีที่ผ่านมา หุ้นนี้ซื้อขายกันราว ${times(reason.multiple)}ของมูลค่าทางบัญชี${nowAt(reason.now)}`;
    case 'own-ev-ebitda': return `หลายปีที่ผ่านมา ทั้งกิจการรวมหนี้มีมูลค่าราว ${times(reason.multiple)}ของกำไรก่อนหักค่าเสื่อม${nowAt(reason.now)}`;
    case 'sector-ev-ebitda': return `${group(reason)} มีมูลค่ารวมหนี้ราว ${times(reason.multiple)}ของกำไรก่อนหักค่าเสื่อม`;
    case 'sector-ps': return `${group(reason)} ซื้อขายกันราว ${times(reason.multiple)}ของยอดขาย`;
    case 'sector-pb': return `${group(reason)} ซื้อขายกันราว ${times(reason.multiple)}ของมูลค่าทางบัญชี`;
    case 'residual-income': return `ทุนของผู้ถือหุ้นทำกำไรได้ปีละ ${percent(reason.roe)} เทียบกับที่ควรได้ ${percent(reason.required)}`;
    case 'reverse-dcf': return Math.abs(reason.implied - reason.past) < VALUATION_CONFIG.reverseDcf.tellingGap
      ? `ราคานี้คาดว่ารายได้จะ${pace(reason.implied)} ใกล้กับ ${reason.years} ปีที่ผ่านมาซึ่ง${pace(reason.past)}`
      : `ราคานี้คาดว่ารายได้จะ${pace(reason.implied)} แต่ ${reason.years} ปีที่ผ่านมา${pace(reason.past)}`;
  }
}

/** Why the figure is rough, most telling first. At most two, so the card stays short. */
export function roughNotes(reasons: readonly RoughReason[], values: readonly number[], price: FormatPrice, hasBand = false): string[] {
  const text: Record<RoughReason, string> = {
    far: 'ตัวเลขนี้ห่างจากราคาตลาดมาก ไม่ควรใช้อ้างอิง',
    'all-methods': reasons.includes('few-main')
      ? 'ข้อมูลไม่พอสำหรับวิธีหลักของธุรกิจแบบนี้ จึงใช้ค่ากลางของทุกวิธี'
      : 'ผลจากวิธีหลักห่างจากราคาราว 2 เท่าขึ้นไป จึงให้ทุกวิธีช่วยกันประเมิน',
    'few-main': '',
    wide: hasBand ? 'แต่ละวิธีให้ผลต่างกันมาก ดูผลของทุกวิธีได้ในรายละเอียด' : `แต่ละวิธีให้ผลต่างกันมาก ตั้งแต่ ${price(Math.min(...values))} ถึง ${price(Math.max(...values))}`,
    foreign: 'เป็นบริษัทต่างประเทศ จึงเทียบกำไรและยอดขาย 12 เดือนล่าสุดกับหุ้นในสหรัฐแทน',
    'one-method': 'ข้อมูลพอให้คำนวณได้แค่วิธีเดียว',
    'stand-in': 'ข้อมูลในงบไม่พอสำหรับวิธีหลัก จึงใช้วิธีสำรองที่หยาบกว่าช่วย',
    'old-statements': 'งบล่าสุดที่มีเก่ากว่าปกติ',
  };
  return (['far', 'wide', 'foreign', 'all-methods', 'old-statements', 'one-method', 'stand-in'] as const).filter((reason) => reasons.includes(reason)).slice(0, 2).map((reason) => text[reason]);
}

/** "สูงกว่าราคาตอนนี้ 12%", measured against the price in the page header. */
export function comparedToPrice(value: number, price: number | null): string | null {
  if (price === null || !(price > 0)) return null;
  const gap = value / price - 1;
  if (Math.abs(gap) < 0.005) return 'ใกล้เคียงราคาตอนนี้';
  return `${gap > 0 ? 'สูง' : 'ต่ำ'}กว่าราคาตอนนี้ ${percent(gap)}`;
}

/** Where the price stands against the band. Never coloured: shares under their band did no better afterwards. */
export function comparedToBand(band: { low: number; high: number }, price: number | null): string | null {
  if (price === null || !(price > 0)) return null;
  if (price < band.low) return `ราคาตอนนี้ต่ำกว่าช่วงนี้ ${percent(1 - price / band.low)}`;
  if (price > band.high) return `ราคาตอนนี้สูงกว่าช่วงนี้ ${percent(price / band.high - 1)}`;
  return 'ราคาตอนนี้อยู่ในช่วงนี้';
}

/** Read under where the price stands: whether the growth it expects is more or less than there has been. */
export function takeaway(reasons: readonly Reason[]): string | null {
  const growth = reasons.find((reason) => reason.id === 'reverse-dcf');
  if (!growth || Math.abs(growth.implied - growth.past) < VALUATION_CONFIG.reverseDcf.tellingGap) return null;
  return growth.implied > growth.past ? 'ราคานี้คาดให้ธุรกิจโตเร็วกว่าที่ผ่านมา' : 'ราคานี้คาดให้ธุรกิจโตช้ากว่าที่ผ่านมา';
}

/** Three figures are as many as an estimate can stand behind. `scale` turns dollars into what is shown. */
export function roundedEstimate(value: number, scale: number): { value: number; digits: number } {
  const shown = value * scale;
  const digits = Math.min(4, Math.max(0, 2 - Math.floor(Math.log10(shown))));
  return { value: Number(shown.toPrecision(3)) / scale, digits };
}

/** What analysts expect next, set against the price. */
export function outlookText(eps: number, price: number | null, format: FormatPrice): string {
  if (eps <= 0) return 'นักวิเคราะห์คาดว่าปีงบหน้ายังขาดทุน';
  const text = `นักวิเคราะห์คาดกำไรปีงบหน้า ${format(eps)} ต่อหุ้น`;
  return price !== null && price > 0 ? `${text} ราคาตอนนี้คิดเป็น ${times(price / eps)}ของกำไรนั้น` : text;
}

const QUALITY_NAME: Record<QualityId, string> = {
  roic: 'กำไรต่อเงินที่ลงทุนในธุรกิจ', roe: 'กำไรต่อทุนผู้ถือหุ้น', margin: 'กำไรสุทธิต่อยอดขาย', growth: 'รายได้โตต่อปี', debt: 'หนี้สุทธิต่อกำไรก่อนหักค่าเสื่อม',
};
/** The business beside others of its kind, one line a figure. */
export function qualityRows({ items }: Quality): Array<{ label: string; value: string; note: string }> {
  return items.map(({ id, value, middle, place }) => {
    const owed = (amount: number) => amount <= 0 ? 'เงินสดมากกว่าหนี้' : times(amount);
    const written = id === 'debt' ? owed : signedPercent;
    const standing = id === 'debt'
      ? { high: 'หนี้มากกว่ากลุ่ม', middle: 'ใกล้เคียงกลุ่ม', low: 'หนี้น้อยกว่ากลุ่ม' }[place]
      : { high: 'สูงกว่ากลุ่ม', middle: 'ใกล้เคียงกลุ่ม', low: 'ต่ำกว่ากลุ่ม' }[place];
    return { label: QUALITY_NAME[id], value: written(value), note: `${standing} · กลุ่มอยู่ที่ ${written(middle)}` };
  });
}

/** How the share stands to businesses with like figures, now and usually. */
export function goingRateText({ value, usual }: { value: number; usual: number }, price: number | null, format: FormatPrice): string {
  const text = `ธุรกิจที่โต ทำกำไร และมีหนี้ใกล้กัน ตลาดให้ราคาราว ${format(value)} ต่อหุ้น`;
  if (price === null || !(price > 0)) return text;
  const side = (gap: number) => Math.abs(gap) < 0.05 ? 'ใกล้เคียงกัน' : `${gap > 0 ? 'แพง' : 'ถูก'}กว่า ${percent(gap)}`;
  return `${text} ตอนนี้หุ้นนี้${side(price / value - 1)} ปกติ${side(usual)}`;
}

/** Said only when a whole kind of business stands well away from its values. */
export function groupGapText({ kind, gap }: Quality): string | null {
  if (gap === undefined || Math.abs(gap) < 0.15) return null;
  return `หุ้นกลุ่ม${PROFILE_TEXT[kind].label}โดยรวม ราคา${gap > 0 ? 'สูง' : 'ต่ำ'}กว่าที่ประเมินราว ${percent(gap)}`;
}

export const UNAVAILABLE_TEXT: Record<UnavailableReason, string> = {
  pending: 'กำลังรอคำนวณ ลองกลับมาดูใหม่ภายหลัง',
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

/** Today needs only the time; another day is named too. */
function clock(at: string, now: number): string {
  const day = (value: number) => new Date(value).toLocaleDateString('en-CA', { timeZone: BANGKOK_TIME_ZONE });
  return `${day(Date.parse(at)) === day(now) ? formatBangkokTimeOnly(at) : formatBangkokDateTime(at)} น.`;
}

/** What a company without a value is waiting for, and about when to look again. */
export function waitText(wait: ValuationWait, now: number): string {
  if (wait.step === 'full') return 'ตอนนี้มีหุ้นรอคำนวณเต็มแล้ว ยังรับหุ้นนี้เพิ่มไม่ได้';
  const at = clock(wait.readyAt, now);
  switch (wait.step) {
    case 'retry': return `อ่านงบของบริษัทนี้ยังไม่สำเร็จ ระบบจะลองใหม่เอง น่าจะรู้ผลราว ${at}`;
    case 'again': return `ราคาหุ้นเพิ่งถูกปรับ กำลังคำนวณใหม่ น่าจะเสร็จราว ${at}`;
    case 'late': return `ใช้เวลานานกว่าปกติ ระบบจะลองอีกครั้งเอง น่าจะรู้ผลราว ${at}`;
    default: return `กำลังคำนวณหุ้นนี้ครั้งแรก น่าจะเสร็จราว ${at}`;
  }
}

export const METHOD_NAME: Record<MethodId, string> = {
  dcf: 'เงินสดที่ธุรกิจจะทำได้ (DCF 10 ปี)',
  'own-pe': 'P/E ของหุ้นนี้ย้อนหลัง 5 ปี',
  'sector-pe': 'P/E ของธุรกิจใกล้กัน',
  'residual-income': 'กำไรส่วนเกินจากทุน (Residual Income)',
  'own-paffo': 'P/AFFO ของหุ้นนี้ย้อนหลัง 5 ปี',
  'sector-paffo': 'P/AFFO ของกองอสังหาฯ',
  'sector-ev-sales': 'EV/Sales ของธุรกิจใกล้กัน',
  'own-ps': 'ราคาต่อยอดขาย (P/S) ของหุ้นนี้ในอดีต',
  'sector-ps': 'ราคาต่อยอดขาย (P/S) ของหุ้นอื่น',
  'own-ev-ebitda': 'มูลค่ารวมหนี้ต่อกำไรก่อนหักค่าเสื่อม (EV/EBITDA) ของหุ้นนี้ในอดีต',
  'sector-ev-ebitda': 'EV/EBITDA ของธุรกิจใกล้กัน',
  'own-pb': 'ราคาต่อมูลค่าทางบัญชี (P/B) ของหุ้นนี้ในอดีต',
  'sector-pb': 'ราคาต่อมูลค่าทางบัญชี (P/B) ของหุ้นอื่น',
};

/** What the company is, and why that kind of business is valued the way it is. */
export const PROFILE_TEXT: Record<ProfileId, { label: string; why: string }> = {
  bank: { label: 'ธนาคารและสินเชื่อ', why: 'หาเงินจากเงินทุนที่มี จึงดูกำไรต่อทุนเทียบกับมูลค่าทางบัญชี' },
  insurer: { label: 'ประกัน', why: 'ถือสินทรัพย์ลงทุนก้อนใหญ่ จึงดูกำไรคู่กับมูลค่าทางบัญชี' },
  capital: { label: 'จัดการลงทุนและโบรกเกอร์', why: 'กำไรมาจากค่าธรรมเนียมและเงินทุน จึงดูกำไรคู่กับผลตอบแทนต่อทุน' },
  toll: { label: 'เก็บค่าธรรมเนียมทุกรายการ', why: 'กำไรสม่ำเสมอและลงทุนน้อย จึงดูจากกำไรและเงินสด' },
  'managed-care': { label: 'ประกันสุขภาพ', why: 'กำไรบางและแกว่งตามค่ารักษา จึงดูกำไรคู่กับมูลค่าทางบัญชี' },
  'health-service': { label: 'บริการสุขภาพ', why: 'กำไรบาง จึงดูยอดขายคู่กับกำไร' },
  pharma: { label: 'ยา', why: 'กำไรแกว่งตามสิทธิบัตรและการซื้อกิจการ จึงดูหลายวิธีคู่กัน' },
  medtech: { label: 'เครื่องมือแพทย์', why: 'กำไรมักถูกบิดจากการซื้อกิจการ จึงดูยอดขายคู่กับกำไร' },
  chip: { label: 'ชิป', why: 'กำไรขึ้นลงแรงตามรอบ จึงดูยอดขายคู่กับกำไร ไม่ใช้กำไรอย่างเดียว' },
  hardware: { label: 'คอมพิวเตอร์และอุปกรณ์', why: 'แต่ละบริษัทมีหนี้และเงินสดต่างกันมาก จึงดูยอดขายและมูลค่ารวมหนี้' },
  software: { label: 'ซอฟต์แวร์', why: 'รายได้ต่อเนื่องแต่กำไรทางบัญชีแกว่ง จึงดูยอดขายคู่กับกำไร' },
  platform: { label: 'แพลตฟอร์มอินเทอร์เน็ต', why: 'ลงทุนหนักเป็นช่วงๆ จึงดูทั้งกำไร ยอดขาย และเงินสด' },
  young: { label: 'ยังไม่ทำกำไรเต็มที่', why: 'กำไรยังน้อยหรือไม่มี จึงดูจากยอดขายเป็นหลัก' },
  staples: { label: 'ของกินของใช้', why: 'อัตรากำไรค่อนข้างนิ่ง ยอดขายจึงบอกมูลค่าได้ดี' },
  retail: { label: 'ค้าปลีกและเสื้อผ้า', why: 'กำไรต่อยอดขายบางและแกว่ง จึงดูยอดขายคู่กับกำไร' },
  leisure: { label: 'ร้านอาหาร โรงแรม บันเทิง', why: 'หลายแห่งมีหนี้สูง จึงดูมูลค่ารวมหนี้คู่กับกำไร' },
  distributor: { label: 'ค้าส่ง', why: 'กำไรบางแต่หมุนของเร็ว จึงดูหลายวิธีคู่กัน' },
  service: { label: 'บริการธุรกิจ', why: 'รายได้สม่ำเสมอ จึงดูยอดขายคู่กับกำไร' },
  defense: { label: 'การบินและอาวุธ', why: 'สัญญายาวหลายปี จึงดูมูลค่ารวมหนี้เทียบกำไรก่อนหักค่าเสื่อม' },
  industrial: { label: 'อุตสาหกรรม', why: 'มีหนี้และเครื่องจักรมาก จึงดูกำไรคู่กับมูลค่ารวมหนี้' },
  vehicle: { label: 'รถและเครื่องจักร', why: 'ใช้โรงงานและหนี้มาก จึงดูมูลค่ารวมหนี้เทียบกำไรก่อนหักค่าเสื่อม' },
  builder: { label: 'สร้างบ้านและก่อสร้าง', why: 'มูลค่าอยู่ที่ที่ดินและงานในมือ จึงดูมูลค่าทางบัญชีคู่กับกำไร' },
  airline: { label: 'สายการบินและท่องเที่ยว', why: 'มีหนี้และเครื่องบินหรือเรือมาก จึงดูมูลค่ารวมหนี้เทียบกำไรก่อนหักค่าเสื่อม' },
  freight: { label: 'ขนส่งสินค้า', why: 'ลงทุนรางและรถมาก จึงดูกำไรคู่กับมูลค่ารวมหนี้' },
  lessor: { label: 'ให้เช่าเครื่องจักรและยานพาหนะ', why: 'มูลค่าอยู่ที่ของที่ให้เช่า จึงดูมูลค่าทางบัญชีคู่กับกำไร' },
  oil: { label: 'น้ำมันและก๊าซ', why: 'กำไรขึ้นลงตามราคาน้ำมัน จึงใช้กำไรเฉลี่ยทั้งรอบ ไม่ใช่ปีที่ดีที่สุด' },
  refiner: { label: 'โรงกลั่นและเชื้อเพลิง', why: 'ค่าการกลั่นขึ้นลงเป็นรอบ จึงใช้กำไรเฉลี่ยทั้งรอบ' },
  material: { label: 'เคมี โลหะ เหมือง', why: 'ใช้โรงงานและเหมืองมาก จึงดูมูลค่ารวมหนี้เทียบกำไรก่อนหักค่าเสื่อม' },
  utility: { label: 'ไฟฟ้า น้ำ ก๊าซ', why: 'รัฐคุมกำไรตามสินทรัพย์ จึงดูมูลค่าทางบัญชีคู่กับกำไร' },
  midstream: { label: 'ท่อส่งพลังงาน', why: 'มีหนี้มากแต่รายได้ตามสัญญา จึงดูกำไรคู่กับมูลค่ารวมหนี้' },
  'telecom-media': { label: 'โทรคมนาคมและสื่อ', why: 'กำไรทางบัญชีแกว่งจากหนี้และค่าเสื่อม จึงดูจากยอดขายและเงินสด' },
  property: { label: 'กองอสังหาฯ', why: 'รายได้คือค่าเช่า จึงดูเงินสดจากค่าเช่า ไม่ใช่กำไรทางบัญชี' },
};

const CATEGORY_NAME: Record<Category, string> = {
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
    ['ประเภทหุ้น', item.profile ? PROFILE_TEXT[item.profile].label : item.category === null ? null : CATEGORY_NAME[item.category]],
    ['รายได้โตเริ่มต้น', item.wacc !== undefined && item.growthStart !== null ? `${signedPercent(item.growthStart)} ต่อปี` : null],
    ['โตเต็มที่ก่อนเริ่มช้าลง', item.fullGrowthYears === undefined ? null : item.fullGrowthYears === 0 ? 'ช้าลงตั้งแต่ปีแรก' : `${item.fullGrowthYears} ปี`],
    ['โตระยะยาวหลังปีที่ 10', item.wacc === undefined ? null : `${signedPercent(item.terminalGrowth)} ต่อปี`],
    ['เงินสดที่เหลือต่อรายได้', item.cashMargin === undefined ? null : signedPercent(item.cashMargin)],
    ['เงินสดที่เหลือต่อรายได้เมื่อโตเต็มที่', item.matureMargin === undefined || item.matureMargin === null ? null : signedPercent(item.matureMargin)],
    ['อัตราคิดลด (WACC)', item.wacc === undefined ? null : percent(item.wacc)],
    ['ผลตอบแทนที่ผู้ถือหุ้นควรได้', item.costOfEquity === null ? null : percent(item.costOfEquity)],
    ['Beta 5 ปีเทียบ SPY', item.beta === null ? null : item.beta.toFixed(2)],
    ['ดอกเบี้ยพันธบัตรสหรัฐ 10 ปี', item.costOfEquity === null ? null : `${(item.riskFree * 100).toFixed(2)}%`],
    [item.category === null ? 'กำไรต่อหุ้น 12 เดือนล่าสุด' : 'กำไรต่อหุ้นปกติ', item.normalEps === null || item.category === 'reit' ? null : price(item.normalEps)],
    ['อัตรากำไรสุทธิปกติ', item.netMargin === null || item.category === 'reit' ? null : signedPercent(item.netMargin)],
    ['อัตรากำไรก่อนหักค่าเสื่อมปกติ', item.ebitdaMargin === undefined ? null : signedPercent(item.ebitdaMargin)],
    ['เงินสดจากค่าเช่าต่อหุ้น (AFFO)', item.affoPerShare === undefined ? null : price(item.affoPerShare)],
    ['มูลค่าทางบัญชีต่อหุ้น', item.bookPerShare === undefined ? null : price(item.bookPerShare)],
    ['ผลตอบแทนต่อทุน (ROE) ปกติ', item.roe === undefined ? null : signedPercent(item.roe)],
    ['ราคาตอนนี้ต้องโตปีละ', item.impliedGrowth === undefined ? null : signedPercent(item.impliedGrowth)],
  ];
  return rows.flatMap(([label, value]) => value === null ? [] : [{ label, value }]);
}
