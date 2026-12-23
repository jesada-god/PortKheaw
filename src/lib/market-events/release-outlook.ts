import { SUMMARY_COPY, WATCH_COPY } from './release-summary-copy';
import {
  compareWithForecast,
  displayValue,
  formatReleaseGap,
  formatReleaseValue,
  NEAR_BANDS,
  utcDayOf,
  type ForecastCase,
  type ReleaseFigureView,
  type ReleaseRow,
} from './release-figures';
import type { MarketEvent, MarketEventKind } from './types';

/**
 * Which way US stocks and gold tend to lean, and why: three cases before a
 * release, one summary of what happened after it.
 *
 * This is general economic knowledge, written and reviewed by hand. Nothing in
 * the app measured it, which is why it is the ONE place on the calendar allowed
 * to describe a tendency. The owner approved that exception on 2026-12-24 for
 * this block only; its limits are in `docs/market-events-figures.md`. The
 * banned-word lists still apply here in full.
 *
 * The sentences below are the ones shown BEFORE. What is said afterwards is in
 * `release-summary-copy.ts` and shares none of them.
 */

export type Lean = 'มีโอกาสขึ้น' | 'มีโอกาสลง' | 'ไปได้สองทาง' | 'อาจขยับน้อย';

interface CaseCopy {
  stocks: Lean;
  gold: Lean;
  /** Same meaning and direction, different sentence. */
  bodies: readonly [string, string, string];
}

type KindCopy = Record<ForecastCase, CaseCopy>;

const NEAR = { stocks: 'อาจขยับน้อย', gold: 'อาจขยับน้อย' } as const;
const BOTH_DOWN = { stocks: 'มีโอกาสลง', gold: 'มีโอกาสลง' } as const;
const BOTH_UP = { stocks: 'มีโอกาสขึ้น', gold: 'มีโอกาสขึ้น' } as const;
const GOLD_DOWN = { stocks: 'ไปได้สองทาง', gold: 'มีโอกาสลง' } as const;
const GOLD_UP = { stocks: 'ไปได้สองทาง', gold: 'มีโอกาสขึ้น' } as const;

/*
 * RATES ARE NEVER ASSUMED TO BE HEADING ANYWHERE. The Fed raised them on
 * 2026-12-09, and a sentence that hopes for a cut was wrong the next morning.
 * Hot data and strong growth: rates may go higher OR stay high for longer. Cool
 * data and weak growth: the pressure on rates may ease. Both hold in a hiking
 * cycle and in a cutting one, and a test keeps every sentence to them.
 *
 * The three cases of one index are read together, so no two may be built alike.
 */
const INFLATION: KindCopy = {
  high: {
    ...BOTH_DOWN,
    bodies: [
      'เงินเฟ้อที่สูงกว่าคาดการณ์แปลว่าราคายังลงยาก ดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น แบบนี้มักกดทั้งหุ้นและทอง',
      'หุ้นกับทองมักโดนกดทั้งคู่ เพราะดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น เงินฝากกับบอนด์จึงดูน่าสนใจกว่า',
      'ของที่แพงขึ้นเร็วเป็นโจทย์ยากของ Fed ดอกเบี้ยจึงอาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักเป็นแรงกดต่อทั้งหุ้นและทอง',
    ],
  },
  near: {
    ...NEAR,
    bodies: [
      'ไม่มีเรื่องให้แปลกใจมาก หุ้นและทองอาจขยับไม่มาก คนมักหันไปดูว่าหมวดไหนแพงขึ้นหรือถูกลงแทน',
      'ที่น่าดูต่อคือรายละเอียดข้างใน และตัวเลขเก่าถ้ามีการปรับ ส่วนหุ้นกับทองมักขยับน้อย',
      'เมื่อภาพเงินเฟ้อไม่เปลี่ยน มุมมองเรื่องดอกเบี้ยก็มักเหมือนเดิม หุ้นกับทองก็อาจนิ่ง ๆ',
    ],
  },
  low: {
    ...BOTH_UP,
    bodies: [
      'หุ้นกับทองมักได้แรงหนุนทั้งคู่ เพราะแรงกดดันด้านดอกเบี้ยอาจเบาลงเมื่อราคาขึ้นช้ากว่าคาดการณ์',
      'พอเงินเฟ้อเย็นกว่าคาดการณ์ แรงกดดันด้านดอกเบี้ยก็อาจเบาลง ทั้งหุ้นและทองจึงมักได้แรงหนุน',
      'แบบนี้มักหนุนทั้งหุ้นและทอง เพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง ต้นทุนเงินจึงไม่หนักขึ้นไปอีก',
    ],
  },
};

export const OUTLOOK_COPY: Partial<Record<MarketEventKind, KindCopy>> = {
  CPI: INFLATION,
  PPI: INFLATION,
  PCE: INFLATION,
  NFP: {
    high: {
      ...GOLD_DOWN,
      bodies: [
        'จ้างงานแข็งแรง ดอกเบี้ยจึงอาจสูงขึ้นหรืออยู่สูงนานขึ้น ทองมักโดนกด ส่วนหุ้นไปได้สองทาง เพราะกำไรบริษัทอาจดีแต่ต้นทุนเงินก็แพง',
        'ทองมักโดนกดเพราะดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น ฝั่งหุ้นต้องชั่งระหว่างเศรษฐกิจที่ดีกับต้นทุนกู้เงินที่แพง',
        'คนมีงานทำมากขึ้นช่วยให้บริษัทขายของได้ หุ้นจึงอาจขึ้น แต่ก็อาจลงได้ เพราะดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักกดทองด้วย',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ไม่มีเรื่องให้แปลกใจมาก หุ้นและทองอาจขยับไม่มาก คนมักดูอัตราว่างงานกับค่าแรงต่อ',
        'ตัวเลขเดือนก่อนที่ถูกปรับอาจสำคัญกว่า ส่วนหุ้นกับทองมักขยับน้อย เพราะภาพแรงงานไม่เปลี่ยน',
        'เมื่อยอดจ้างงานไม่มีเรื่องใหม่ หุ้นกับทองก็อาจนิ่ง ๆ รายละเอียดอย่างค่าแรงมักถูกจับตามากกว่า',
      ],
    },
    low: {
      ...GOLD_UP,
      bodies: [
        'แรงกดดันด้านดอกเบี้ยอาจเบาลงเมื่อบริษัทจ้างคนน้อยลง ทองจึงมักได้แรงหนุน ส่วนหุ้นอาจขึ้นเพราะเรื่องดอกเบี้ย หรือลงถ้าคนกลัวเศรษฐกิจถดถอย',
        'หุ้นไปได้สองทาง เพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง แต่กำไรบริษัทก็อาจแผ่วตามเศรษฐกิจ ส่วนทองมักได้แรงหนุนเมื่อบอนด์ยีลด์ลง',
        'ถ้าอ่อนแค่นิดหน่อย หุ้นอาจได้ประโยชน์จากแรงกดดันด้านดอกเบี้ยที่อาจเบาลง แต่ถ้าอ่อนมากคนอาจหนีหุ้น ส่วนทองมักได้แรงหนุนทั้งสองแบบ',
      ],
    },
  },
  GDP: {
    high: {
      ...GOLD_DOWN,
      bodies: [
        'เศรษฐกิจที่โตเร็วอาจพาดอกเบี้ยให้สูงขึ้นหรืออยู่สูงนานขึ้น ทองมักโดนกด ส่วนหุ้นอาจได้แรงหนุนจากกำไร หรือโดนต้นทุนเงินถ่วง',
        'หุ้นไปได้สองทาง เพราะเศรษฐกิจดีช่วยยอดขายบริษัท แต่ดอกเบี้ยก็อาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักกดทองด้วย',
        'คนและบริษัทใช้จ่ายกันมากขึ้นอาจหนุนหุ้น แต่ดอกเบี้ยที่อาจสูงขึ้นหรืออยู่สูงนานขึ้นก็เป็นแรงถ่วง ฝั่งทองมักโดนกดเพราะถือแล้วไม่ได้ดอกเบี้ย',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ไม่มีเรื่องให้แปลกใจมาก หุ้นและทองอาจขยับไม่มาก คนมักดูว่าโตจากการใช้จ่ายหรือจากสต็อกสินค้า',
        'GDP เล่าเรื่องไตรมาสที่ผ่านไปแล้ว หุ้นกับทองมักขยับน้อย ที่น่าดูคือตัวเลขรอบก่อนถูกปรับแค่ไหน',
        'เมื่อภาพเศรษฐกิจไม่เปลี่ยน หุ้นกับทองก็อาจนิ่ง ๆ ความสนใจมักย้ายไปที่การใช้จ่ายของผู้บริโภค',
      ],
    },
    low: {
      ...GOLD_UP,
      bodies: [
        'แรงกดดันด้านดอกเบี้ยอาจเบาลงเมื่อเศรษฐกิจโตช้า ทองจึงมักได้แรงหนุน ส่วนหุ้นอาจขึ้นเพราะเรื่องดอกเบี้ย หรือลงเพราะกลัวถดถอย',
        'ทองมักได้แรงหนุนเมื่อคนมองหาที่พักเงิน ฝั่งหุ้นต้องชั่งระหว่างแรงกดดันด้านดอกเบี้ยที่อาจเบาลงกับกำไรบริษัทที่อาจแผ่ว',
        'ชะลอเล็กน้อยอาจดีกับหุ้นเพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง แต่ถ้าชะลอแรงคนอาจหนีหุ้น ฝั่งทองมักได้แรงหนุนทั้งสองแบบ',
      ],
    },
  },
  /* INVERTED: a HIGH number is a WEAK labour market. */
  JOBLESS_CLAIMS: {
    high: {
      ...GOLD_UP,
      bodies: [
        'คนตกงานเพิ่มแปลว่าแรงงานอ่อนลง แรงกดดันด้านดอกเบี้ยจึงอาจเบาลง ทองมักได้แรงหนุน ส่วนหุ้นอาจขึ้นเพราะเรื่องดอกเบี้ย หรือลงเพราะกลัวเศรษฐกิจชะลอ',
        'ทองมักได้แรงหนุนเพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง ฝั่งหุ้นต้องชั่งระหว่างเรื่องนี้กับความกังวลว่าคนจะใช้จ่ายน้อยลง',
        'ตัวเลขนี้ยิ่งสูงยิ่งแปลว่าแรงงานอ่อน หุ้นอาจขึ้นเพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง หรือลงเพราะกลัวกำไรหด ส่วนทองมักได้แรงหนุน',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ไม่มีเรื่องให้แปลกใจมาก หุ้นและทองอาจขยับไม่มาก คนมักดูยอดผู้รับสวัสดิการต่อเนื่องแทน',
        'ตัวเลขนี้ออกทุกสัปดาห์ หุ้นกับทองมักขยับน้อยถ้าไม่มีเรื่องใหม่ ที่น่าดูคือยอดสัปดาห์ก่อนถูกปรับไหม',
        'เมื่อภาพแรงงานไม่เปลี่ยน หุ้นกับทองก็อาจนิ่ง ๆ คนมักดูทิศทางหลายสัปดาห์ต่อกันมากกว่า',
      ],
    },
    low: {
      ...GOLD_DOWN,
      bodies: [
        'ดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้นถ้าแรงงานยังแข็งแรง ทองมักโดนกด ส่วนหุ้นอาจได้แรงหนุนจากคนที่ยังมีเงินใช้จ่าย หรือโดนต้นทุนเงินถ่วง',
        'หุ้นไปได้สองทาง เพราะคนมีงานทำดีต่อเศรษฐกิจ แต่ดอกเบี้ยก็อาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักกดทองด้วย',
        'บริษัทยังไม่ค่อยปลดคน กำลังซื้อที่ดีอาจหนุนหุ้น แต่ดอกเบี้ยที่อาจสูงขึ้นหรืออยู่สูงนานขึ้นก็เป็นแรงถ่วง ทองมักโดนกดจากเรื่องดอกเบี้ยเช่นกัน',
      ],
    },
  },
  FOMC: {
    high: {
      ...BOTH_DOWN,
      bodies: [
        'ดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น แบบนี้มักกดทั้งหุ้นและทอง',
        'หุ้นกับทองมักโดนกดทั้งคู่ เพราะดอกเบี้ยอาจสูงขึ้นหรืออยู่สูงนานขึ้น และเงินฝากหรือบอนด์ดูน่าสนใจกว่า',
        'ถ้า Fed ส่งสัญญาณว่ายังห่วงเงินเฟ้อ ดอกเบี้ยก็อาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักเป็นแรงกดต่อทั้งหุ้นและทอง',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ไม่มีเรื่องให้แปลกใจมาก หุ้นและทองอาจขยับไม่มาก คนมักรอฟังถ้อยคำในแถลงการณ์แทน',
        'ช่วงแถลงข่าวหลังประกาศอาจสำคัญกว่าตัวผลเอง หุ้นกับทองมักขยับน้อยในตอนแรก',
        'เมื่อผลออกมาอย่างที่คิด หุ้นกับทองก็อาจนิ่ง ๆ ความสนใจมักย้ายไปที่มุมมองดอกเบี้ยข้างหน้า',
      ],
    },
    low: {
      ...BOTH_UP,
      bodies: [
        'หุ้นกับทองมักได้แรงหนุนทั้งคู่ เพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง และเงินฝากดูน่าสนใจน้อยลง',
        'คนมักกล้ารับความเสี่ยงมากขึ้นเมื่อแรงกดดันด้านดอกเบี้ยอาจเบาลง ทั้งหุ้นและทองจึงมักได้แรงหนุน',
        'แบบนี้มักหนุนทั้งหุ้นและทอง เพราะแรงกดดันด้านดอกเบี้ยอาจเบาลง และต้นทุนกู้ยืมก็ไม่หนักขึ้นไปอีก',
      ],
    },
  },
};

export const OUTLOOK_DISCLAIMER_TH =
  'เป็นแนวโน้มทั่วไป ไม่ใช่คำแนะนำการลงทุน ตลาดอาจตอบสนองต่างออกไป';

export interface Leans {
  stocks: Lean;
  gold: Lean;
}

export interface OutlookCaseView extends Leans {
  id: ForecastCase;
  titleTh: string;
  bodyTh: string;
}

export interface OutlookSummary extends Leans {
  /** The label under the number, reused when several releases are combined. */
  resultTh: string;
  bodyTh: string;
  watchTh: string;
}

export interface ReleaseOutlook {
  headingTh: string;
  /** "รอตัวเลขอัปเดต" while a due number has not arrived. */
  statusTh: string | null;
  introTh: string | null;
  /** The three possibilities. Empty once the number is out. */
  cases: OutlookCaseView[];
  /**
   * What the result may mean. Null until there is an actual AND a forecast to
   * hold it to, and always null while the direction flag is off.
   */
  summary: OutlookSummary | null;
  revisionTh: string | null;
}

/** What the page is handed for one release: its numbers, and what they tend to mean. */
export type ReleaseView = ReleaseFigureView & { outlook: ReleaseOutlook | null };

const CASES: readonly ForecastCase[] = ['high', 'near', 'low'];
const BEFORE_TH = 'ถ้าตัวเลขออกมา...';
const RESULT_TH = 'หลังตัวเลขออก';

/** Past this, a number that never arrived is reported as missing, not awaited. */
const WAIT_MS = 24 * 60 * 60_000;

/**
 * Which of the three phrasings a release gets: fixed by its kind and date, so a
 * refresh never changes it. Counting periods rather than hashing is what makes
 * two consecutive releases of one kind always differ. Weeks start on Monday, so
 * a claims report moved to Wednesday by a holiday still counts as the next one.
 */
export function phrasingIndex(event: MarketEvent): number {
  const day = utcDayOf(event.at);
  const period = event.kind === 'JOBLESS_CLAIMS'
    ? Math.floor((Date.parse(day) / 86_400_000 + 3) / 7)
    : Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  // Offset by kind, because CPI, PPI and PCE share one set of sentences.
  return (period + Object.keys(OUTLOOK_COPY).indexOf(event.kind)) % 3;
}

export function buildReleaseOutlook(
  event: MarketEvent,
  row: ReleaseRow | null,
  now: string | Date,
  /** False when biquote could not be read, so a missing number proves nothing. */
  sourceAnswered: boolean,
  /** `marketEventsResultDirectionEnabled`. Off: the numbers and the gap, no direction. */
  directionAfterRelease = false,
): ReleaseOutlook | null {
  const copy = OUTLOOK_COPY[event.kind];
  if (!copy) return null;
  if (row && row.actual !== null) {
    return afterRelease(event, row, row.actual, copy, directionAfterRelease);
  }

  const sinceRelease = new Date(now).valueOf() - Date.parse(event.at);
  if (sinceRelease >= WAIT_MS) {
    return sourceAnswered ? { ...EMPTY, introTh: 'แหล่งข้อมูลไม่มีตัวเลขจริงของงวดนี้' } : null;
  }

  const phrasing = phrasingIndex(event);
  const titles = caseTitles(event.kind, row);
  return {
    ...EMPTY,
    headingTh: BEFORE_TH,
    statusTh: sinceRelease >= 0 ? 'รอตัวเลขอัปเดต' : null,
    introTh: row === null || row.forecast === null
      ? 'ยังไม่มีตัวเลขคาดการณ์จากแหล่งข้อมูล จึงอธิบายแบบกว้าง ๆ'
      : openingTh(row, row.forecast, phrasing),
    cases: CASES.map((id) => ({
      id, titleTh: titles[id], stocks: copy[id].stocks, gold: copy[id].gold, bodyTh: copy[id].bodies[phrasing],
    })),
  };
}

const EMPTY: ReleaseOutlook = {
  headingTh: RESULT_TH, statusTh: null, introTh: null, cases: [], summary: null, revisionTh: null,
};

function afterRelease(
  event: MarketEvent,
  row: ReleaseRow,
  actualValue: number,
  copy: KindCopy,
  directionAfterRelease: boolean,
): ReleaseOutlook {
  const revisionTh = revisionOf(row);
  const result = compareWithForecast(event.kind, row);
  if (!result || row.forecast === null || event.kind === 'FOMC') {
    return { ...EMPTY, introTh: withoutForecastTh(row, actualValue), revisionTh };
  }

  const forecast = formatReleaseValue(row.forecast, row);
  const gap = formatReleaseGap(actualValue, row.forecast, row);
  const exact = result.labelTh === 'ตามคาด';
  const above = displayValue(actualValue, row) > displayValue(row.forecast, row);
  const resultTh = `${result.labelTh}${exact ? '' : ` ${gap}`}`;
  if (!directionAfterRelease) {
    return { ...EMPTY, headingTh: resultTh, introTh: comparisonTh(event, row, actualValue, forecast), revisionTh };
  }

  const phrasing = phrasingIndex(event);
  const { stocks, gold } = copy[result.id];
  const values: Record<string, string> = {
    a: formatReleaseValue(actualValue, row),
    f: forecast,
    d: gap,
    near: exact
      ? 'เท่ากับคาดการณ์'
      : `${above ? 'มากกว่า' : 'น้อยกว่า'}คาดการณ์ ${forecast} เพียง ${gap}`,
  };
  return {
    ...EMPTY,
    headingTh: `${resultTh}: ${leansTh({ stocks, gold })}`,
    summary: {
      resultTh: result.labelTh,
      stocks,
      gold,
      bodyTh: SUMMARY_COPY[event.kind][result.id][phrasing]
        .replace(/\{(\w+)\}/g, (_match, key: string) => values[key]),
      watchTh: WATCH_COPY[event.kind][phrasing],
    },
    revisionTh,
  };
}

/** "ทองมีโอกาสขึ้น หุ้นยังไปได้สองทาง" — the clearer of the two is said first. */
function leansTh({ stocks, gold }: Leans): string {
  const say = (lean: Lean) => (lean === 'ไปได้สองทาง' ? `ยัง${lean}` : lean);
  if (stocks === gold) return `หุ้นและทอง${say(gold)}`;
  return stocks === 'ไปได้สองทาง'
    ? `ทอง${say(gold)} หุ้น${say(stocks)}`
    : `หุ้น${say(stocks)} ทอง${say(gold)}`;
}

const RESULT_NAME: Record<MarketEventKind, string> = {
  CPI: 'เงินเฟ้อผู้บริโภค',
  PPI: 'เงินเฟ้อฝั่งผู้ผลิต',
  PCE: 'Core PCE ',
  GDP: 'GDP ',
  NFP: 'ยอดจ้างงาน',
  JOBLESS_CLAIMS: 'ยอดขอรับสวัสดิการว่างงาน',
  FOMC: 'ดอกเบี้ย',
};

/** The number against its forecast and against last time. Arithmetic, no meaning. */
function comparisonTh(event: MarketEvent, row: ReleaseRow, actualValue: number, forecast: string): string {
  const actual = formatReleaseValue(actualValue, row);
  const against = (otherValue: number, other: string) => {
    if (actual === other) return 'เท่ากับ';
    return displayValue(actualValue, row) > displayValue(otherValue, row) ? 'สูงกว่า' : 'ต่ำกว่า';
  };
  const said = `${RESULT_NAME[event.kind]}ออกมา ${actual} ${against(row.forecast!, forecast)}คาดการณ์ ${forecast}`;
  const previousValue = row.revisedPrevious ?? row.previous;
  if (previousValue === null) return said;
  const previous = formatReleaseValue(previousValue, row);
  return `${said} และ${against(previousValue, previous)}ครั้งก่อนที่ ${previous}`;
}

/** States the change from last time and stops there: no forecast, no direction. */
function withoutForecastTh(row: ReleaseRow, actualValue: number): string {
  const actual = formatReleaseValue(actualValue, row);
  // A rate can match its forecast and still come with a surprising statement.
  const why = row.forecast === null
    ? 'ไม่มีตัวเลขคาดการณ์ให้เทียบ'
    : 'ตัวเลขอย่างเดียวบอกไม่ได้ว่าท่าทีของ Fed เปลี่ยนไปแค่ไหน';
  const previousValue = row.revisedPrevious ?? row.previous;
  if (previousValue === null) return `ออกมา ${actual} แต่ไม่มีตัวเลขครั้งก่อนให้เทียบ และ${why}`;
  const previous = formatReleaseValue(previousValue, row);
  const change = actual === previous
    ? `เท่ากับครั้งก่อนที่ ${previous}`
    : `${displayValue(actualValue, row) > displayValue(previousValue, row) ? 'เพิ่ม' : 'ลด'}จากครั้งก่อนที่ ${previous}`;
  return `ออกมา ${actual} ${change} แต่${why}`;
}

function revisionOf(row: ReleaseRow): string | null {
  if (row.previous === null || row.revisedPrevious === null) return null;
  const from = formatReleaseValue(row.previous, row);
  const to = formatReleaseValue(row.revisedPrevious, row);
  return from === to ? null : `ครั้งก่อนถูกปรับจาก ${from} เป็น ${to}`;
}

function caseTitles(kind: MarketEventKind, row: ReleaseRow | null): Record<ForecastCase, string> {
  if (kind === 'FOMC') {
    return {
      high: 'เข้มงวดกว่าที่ตลาดคิด', near: 'ใกล้เคียงที่ตลาดคิด', low: 'ผ่อนคลายกว่าที่ตลาดคิด',
    };
  }
  const band = NEAR_BANDS[kind];
  const near = band ? 'ใกล้เคียงคาด' : 'ตามคาด';
  if (!row || row.forecast === null) return { high: 'สูงกว่าคาด', near, low: 'ต่ำกว่าคาด' };

  const print = (value: number) => formatReleaseValue(value, row);
  const middle = displayValue(row.forecast, row);
  const size = band && band.multiplier === row.multiplier ? band.size : 0;
  const top = print(middle + size);
  const bottom = print(middle - size);
  // A hyphen beside a minus sign is unreadable: "−19K-31K".
  const joiner = middle - size < 0 ? ' ถึง ' : '-';
  return {
    high: `สูงกว่าคาด (มากกว่า ${top})`,
    near: size > 0 ? `${near} (${bottom}${joiner}${top})` : `ตามคาด (${print(middle)})`,
    low: `ต่ำกว่าคาด (น้อยกว่า ${bottom})`,
  };
}

function openingTh(row: ReleaseRow, forecastValue: number, phrasing: number): string | null {
  const previousValue = row.revisedPrevious ?? row.previous;
  if (previousValue === null) return null;
  const forecast = formatReleaseValue(forecastValue, row);
  const previous = formatReleaseValue(previousValue, row);
  if (forecast === previous) return null;
  const up = displayValue(forecastValue, row) > displayValue(previousValue, row);
  return [
    `คาดการณ์อยู่ที่ ${forecast} ${up ? 'เพิ่ม' : 'ลด'}จากครั้งก่อนที่ ${previous}`,
    `ครั้งก่อนอยู่ที่ ${previous} ส่วนคาดการณ์รอบนี้คือ ${forecast} ซึ่ง${up ? 'สูง' : 'ต่ำ'}กว่า`,
    `ตัวเลขที่ใช้เทียบคือคาดการณ์ ${forecast} ${up ? 'สูง' : 'ต่ำ'}กว่าครั้งก่อนซึ่งอยู่ที่ ${previous}`,
  ][phrasing];
}

export interface SameTimeView {
  /** Shown until every release in the group has a summary of its own. */
  noteTh: string | null;
  overall: (Leans & { headingTh: string; bodyTh: string }) | null;
}

/** One view per instant that carries several releases. */
export function sameTimeViews(
  events: readonly MarketEvent[],
  releases: Readonly<Record<string, ReleaseView>>,
): SameTimeView[] {
  const byInstant = new Map<string, MarketEvent[]>();
  for (const event of events) {
    if (!releases[event.id]) continue;
    byInstant.set(event.at, [...(byInstant.get(event.at) ?? []), event]);
  }
  return [...byInstant.values()].filter((group) => group.length > 1).flatMap((group): SameTimeView[] => {
    const outlooks = group.map((event) => releases[event.id].outlook);
    const results = group.flatMap((event, index) => {
      const summary = outlooks[index]?.summary;
      return summary ? [{ name: shortName(event), ...summary }] : [];
    });
    if (results.length === group.length) return [{ noteTh: null, overall: combine(results) }];
    const leaning = outlooks.some((outlook) => outlook && (outlook.summary || outlook.cases.length > 0));
    return leaning
      ? [{ noteTh: `${joinTh(group.map(shortName))} ออกเวลาเดียวกัน ผลอาจหักล้างกัน`, overall: null }]
      : [];
  });
}

const SHORT_NAME: Partial<Record<MarketEventKind, string>> = { JOBLESS_CLAIMS: 'ยอดว่างงาน', PCE: 'Core PCE' };
const shortName = (event: MarketEvent) => SHORT_NAME[event.kind] ?? event.kind;
const joinTh = (names: readonly string[]) =>
  (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} กับ ${names[names.length - 1]}`);

type Result = Leans & { name: string; resultTh: string };

function combine(results: readonly Result[]): NonNullable<SameTimeView['overall']> {
  // A release near its forecast is quiet for both assets, so one list serves both.
  const drivers = results.filter((result) => result.stocks !== 'อาจขยับน้อย' || result.gold !== 'อาจขยับน้อย');
  const leans: Leans = {
    stocks: combineLeans(drivers.map((result) => result.stocks)),
    gold: combineLeans(drivers.map((result) => result.gold)),
  };
  const names = joinTh(results.map((result) => result.name));
  const each = results.map((result) => `${result.name} ${result.resultTh}`);
  const outcome = results.every((result) => result.resultTh === results[0].resultTh)
    ? `${names} ${results[0].resultTh}เหมือนกัน`
    : `${each.slice(0, -1).join(', ')} ส่วน ${each[each.length - 1]}`;
  return {
    ...leans,
    headingTh: `ภาพรวม ${names}: ${leansTh(leans)}`,
    bodyTh: `${outcome} ${becauseTh(drivers, leans)}`,
  };
}

export function combineLeans(leans: readonly Lean[]): Lean {
  const left = [...new Set(leans.filter((lean) => lean !== 'อาจขยับน้อย'))];
  if (left.length === 0) return 'อาจขยับน้อย';
  return left.length === 1 ? left[0] : 'ไปได้สองทาง';
}

function becauseTh(drivers: readonly Result[], leans: Leans): string {
  if (drivers.length === 0) return 'ไม่มีตัวไหนต่างจากคาดการณ์มาก ภาพรวมจึงอาจขยับน้อย';
  if (drivers.length === 1) return `ภาพรวมจึงเอนไปทาง ${drivers[0].name}`;
  const reason = (asset: 'stocks' | 'gold') => {
    const naming = (lean: Lean) => joinTh(drivers.filter((item) => item[asset] === lean).map((item) => item.name));
    const up = naming('มีโอกาสขึ้น');
    const down = naming('มีโอกาสลง');
    if (up && down) return `ไปได้สองทาง เพราะ ${up} เอนไปทางขึ้น แต่ ${down} เอนไปทางลง`;
    if (leans[asset] === 'ไปได้สองทาง') return `ไปได้สองทาง เพราะ ${naming('ไปได้สองทาง')} ตีความได้ทั้งด้านเศรษฐกิจและด้านดอกเบี้ย`;
    return `${leans[asset]} เพราะ ${up || down} ให้ภาพเดียวกัน`;
  };
  return `ฝั่งทอง${reason('gold')} ฝั่งหุ้น${reason('stocks')}`;
}
