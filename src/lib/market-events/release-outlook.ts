import {
  compareWithForecast,
  displayValue,
  formatReleaseValue,
  NEAR_BANDS,
  utcDayOf,
  type ForecastCase,
  type ReleaseFigureView,
  type ReleaseRow,
} from './release-figures';
import type { MarketEvent, MarketEventKind } from './types';

/**
 * ก่อนตัวเลขออก — which way US stocks and gold tend to lean, and why.
 *
 * This is general economic knowledge, written and reviewed by hand. Nothing in
 * the app measured it, which is why it is the ONE place on the calendar allowed
 * to describe a tendency. The owner approved that exception on 2026-12-24 for
 * this block only; its limits are in `docs/market-events-figures.md`. The
 * banned-word lists still apply here in full.
 *
 * Every body reads correctly both before a release and after it, so there is
 * one set of sentences and the headings carry the numbers.
 */

export type Lean = 'มักหนุน' | 'มักกด' | 'ไปได้สองทาง' | 'มักขยับน้อย';

interface CaseCopy {
  stocks: Lean;
  gold: Lean;
  /** Same meaning and direction, different sentence. */
  bodies: readonly [string, string, string];
}

type KindCopy = Record<ForecastCase, CaseCopy>;

const NEAR = { stocks: 'มักขยับน้อย', gold: 'มักขยับน้อย' } as const;
const BOTH_DOWN = { stocks: 'มักกด', gold: 'มักกด' } as const;
const BOTH_UP = { stocks: 'มักหนุน', gold: 'มักหนุน' } as const;
const GOLD_DOWN = { stocks: 'ไปได้สองทาง', gold: 'มักกด' } as const;
const GOLD_UP = { stocks: 'ไปได้สองทาง', gold: 'มักหนุน' } as const;

const INFLATION: KindCopy = {
  high: {
    ...BOTH_DOWN,
    bodies: [
      'ราคาขึ้นเร็วกว่าที่ตลาดคิด ดอกเบี้ยอาจต้องอยู่สูงนานขึ้น แบบนี้มักกดทั้งหุ้นและทอง',
      'หุ้นกับทองมักโดนกดทั้งคู่ เพราะคนกังวลว่า Fed จะยังไม่รีบลดดอกเบี้ย',
      'ถ้าเงินเฟ้อยังลงช้า Fed ก็มีเหตุผลให้ตรึงดอกเบี้ยไว้สูง ซึ่งมักเป็นแรงกดต่อทั้งหุ้นและทอง',
    ],
  },
  near: {
    ...NEAR,
    bodies: [
      'ตลาดมักรับรู้ไปก่อนแล้ว หุ้นและทองอาจขยับไม่มาก คนจะหันไปดูว่าหมวดไหนแพงขึ้นหรือถูกลงแทน',
      'หุ้นกับทองมักขยับน้อย เพราะไม่มีเรื่องให้แปลกใจ ที่น่าดูต่อคือรายละเอียดข้างใน และตัวเลขเก่าถ้ามีการปรับ',
      'เมื่อไม่มีอะไรให้ต้องคิดใหม่ หุ้นกับทองก็อาจนิ่ง ๆ ความสนใจมักย้ายไปที่ไส้ในของตัวเลข',
    ],
  },
  low: {
    ...BOTH_UP,
    bodies: [
      'เงินเฟ้อเย็นลงกว่าที่ตลาดคิด Fed มีช่องให้ลดดอกเบี้ยมากขึ้น แบบนี้มักหนุนทั้งหุ้นและทอง',
      'หุ้นกับทองมักได้แรงหนุนทั้งคู่ เพราะคนเริ่มหวังให้ดอกเบี้ยลงเร็วขึ้น',
      'พอแรงกดดันด้านราคาเบาลง ความจำเป็นต้องตรึงดอกเบี้ยสูงก็ลดลง ทั้งหุ้นและทองจึงมักได้แรงหนุน',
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
        'จ้างงานแข็งแรง บอนด์ยีลด์กับดอลลาร์มักขึ้นและกดทอง ส่วนหุ้นไปได้สองทาง เพราะเศรษฐกิจดีแต่ดอกเบี้ยอาจลงช้า',
        'ทองมักโดนกดเพราะดอลลาร์มักแข็งขึ้น ฝั่งหุ้นต้องชั่งระหว่างกำไรบริษัทที่อาจดีกับดอกเบี้ยที่อาจสูงนาน',
        'คนมีงานทำมากขึ้นเป็นข่าวดีของเศรษฐกิจ แต่ Fed ก็ไม่ต้องรีบลดดอกเบี้ย หุ้นจึงอาจขึ้นหรือลงก็ได้ ส่วนทองมักเสียเปรียบ',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ตลาดมักรับรู้ไปก่อนแล้ว หุ้นและทองอาจขยับไม่มาก คนจะดูอัตราว่างงานกับค่าแรงต่อ',
        'หุ้นกับทองมักขยับน้อย เพราะภาพแรงงานไม่ต่างจากที่คิด แต่ตัวเลขเดือนก่อนที่ถูกปรับอาจเปลี่ยนเรื่องได้',
        'เมื่อยอดจ้างงานไม่มีอะไรให้แปลกใจ หุ้นกับทองก็อาจนิ่ง ๆ รายละเอียดอย่างค่าแรงมักถูกจับตามากกว่า',
      ],
    },
    low: {
      ...GOLD_UP,
      bodies: [
        'จ้างงานอ่อนลง ทองมักได้แรงหนุนเพราะคนหวังให้ลดดอกเบี้ย ส่วนหุ้นอาจขึ้นด้วยเหตุผลเดียวกัน หรือลงถ้าอ่อนจนกลัวถดถอย',
        'ทองมักได้แรงหนุนเมื่อบอนด์ยีลด์ลง ฝั่งหุ้นขึ้นอยู่กับว่าคนมองเป็นโอกาสลดดอกเบี้ยหรือสัญญาณเศรษฐกิจแย่',
        'ถ้าอ่อนแค่นิดหน่อย หุ้นอาจชอบเพราะดอกเบี้ยมีโอกาสลง แต่ถ้าอ่อนมากหุ้นอาจลงแทน ส่วนทองมักได้แรงหนุนทั้งสองแบบ',
      ],
    },
  },
  GDP: {
    high: {
      ...GOLD_DOWN,
      bodies: [
        'เศรษฐกิจโตดีกว่าที่ตลาดคิด ทองมักโดนกดเพราะบอนด์ยีลด์กับดอลลาร์มักขึ้น ส่วนหุ้นอาจได้แรงหนุนจากกำไร หรือโดนดอกเบี้ยถ่วง',
        'หุ้นไปได้สองทาง เพราะเศรษฐกิจดีช่วยยอดขายบริษัท แต่ก็อาจเลื่อนการลดดอกเบี้ยออกไป ซึ่งมักกดทองด้วย',
        'เมื่อเศรษฐกิจยังวิ่งไหว Fed ก็ไม่ต้องรีบช่วย ทองมักเสียแรงหนุนและโดนกด ฝั่งหุ้นมีทั้งข่าวดีและข่าวร้ายปนกัน',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ตลาดมักรับรู้ไปก่อนแล้ว หุ้นและทองอาจขยับไม่มาก คนจะดูว่าโตจากการใช้จ่ายหรือจากสต็อกสินค้า',
        'หุ้นกับทองมักขยับน้อย เพราะ GDP เล่าเรื่องไตรมาสที่ผ่านไปแล้ว ที่น่าดูคือตัวเลขรอบก่อนถูกปรับแค่ไหน',
        'เมื่อภาพเศรษฐกิจยังเหมือนที่คิดไว้ หุ้นกับทองก็อาจนิ่ง ๆ ความสนใจมักย้ายไปที่การใช้จ่ายของผู้บริโภค',
      ],
    },
    low: {
      ...GOLD_UP,
      bodies: [
        'เศรษฐกิจโตช้ากว่าที่ตลาดคิด ทองมักได้แรงหนุนเพราะคนหวังให้ลดดอกเบี้ย ส่วนหุ้นอาจขึ้นตามความหวังนั้น หรือลงเพราะกลัวถดถอย',
        'หุ้นไปได้สองทาง เพราะดอกเบี้ยอาจลงแต่กำไรบริษัทก็อาจแผ่ว ส่วนทองมักได้แรงหนุนเมื่อคนมองหาที่พักเงิน',
        'ชะลอเล็กน้อยอาจเป็นข่าวดีของหุ้นเพราะ Fed มีเหตุผลให้ผ่อนคลาย แต่ถ้าชะลอแรงคนอาจหนีหุ้น ฝั่งทองมักได้แรงหนุน',
      ],
    },
  },
  /* INVERTED: a HIGH number is a WEAK labour market. */
  JOBLESS_CLAIMS: {
    high: {
      ...GOLD_UP,
      bodies: [
        'ตลาดแรงงานดูอ่อนลง ทองมักได้แรงหนุนเพราะคนหวังให้ลดดอกเบี้ย ส่วนหุ้นไปได้สองทาง ถ้าสูงมากคนอาจเริ่มกลัวเศรษฐกิจชะลอ',
        'ทองมักได้แรงหนุน เพราะคนตกงานเพิ่มทำให้ Fed มีเหตุผลลดดอกเบี้ย ฝั่งหุ้นอาจชอบเรื่องดอกเบี้ย หรือกังวลเรื่องเศรษฐกิจก็ได้',
        'ตัวเลขนี้ยิ่งสูงยิ่งแปลว่าแรงงานอ่อน หุ้นจึงอาจขึ้นเพราะหวังดอกเบี้ยลง หรือลงเพราะกลัวกำไรหด ส่วนทองมักได้แรงหนุน',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ตลาดมักรับรู้ไปก่อนแล้ว หุ้นและทองอาจขยับไม่มาก คนจะดูยอดผู้รับสวัสดิการต่อเนื่องแทน',
        'หุ้นกับทองมักขยับน้อย เพราะตัวเลขนี้ออกทุกสัปดาห์และไม่มีเรื่องใหม่ ที่น่าดูคือยอดสัปดาห์ก่อนถูกปรับไหม',
        'เมื่อภาพแรงงานไม่ต่างจากที่ตลาดคิด หุ้นกับทองก็อาจนิ่ง ๆ คนมักดูทิศทางหลายสัปดาห์ต่อกันมากกว่า',
      ],
    },
    low: {
      ...GOLD_DOWN,
      bodies: [
        'แรงงานยังแข็งแรง ทองมักโดนกดเพราะดอกเบี้ยอาจลงช้า ส่วนหุ้นอาจได้แรงหนุนจากเศรษฐกิจที่ดี หรือโดนดอกเบี้ยถ่วงก็ได้',
        'หุ้นไปได้สองทาง เพราะคนตกงานน้อยดีต่อเศรษฐกิจ แต่ Fed ก็ไม่ต้องรีบลดดอกเบี้ย ซึ่งมักกดทอง',
        'ตัวเลขนี้ยิ่งต่ำยิ่งแปลว่าบริษัทยังไม่ปลดคน ทองมักโดนกดเพราะความหวังลดดอกเบี้ยเบาลง ฝั่งหุ้นมีทั้งแรงหนุนและแรงถ่วง',
      ],
    },
  },
  FOMC: {
    high: {
      ...BOTH_DOWN,
      bodies: [
        'ดอกเบี้ยอาจอยู่สูงนานกว่าที่หวัง แบบนี้มักกดทั้งหุ้นและทอง',
        'หุ้นกับทองมักโดนกดทั้งคู่ เพราะต้นทุนกู้ยืมสูงขึ้น และเงินฝากหรือบอนด์ดูน่าสนใจกว่า',
        'ถ้า Fed ส่งสัญญาณว่ายังห่วงเงินเฟ้อ คนก็ต้องเลื่อนความหวังเรื่องลดดอกเบี้ย ซึ่งมักเป็นแรงกดต่อทั้งหุ้นและทอง',
      ],
    },
    near: {
      ...NEAR,
      bodies: [
        'ตลาดมักรับรู้ไปก่อนแล้ว หุ้นและทองอาจขยับไม่มาก คนจะรอฟังถ้อยคำในแถลงการณ์แทน',
        'หุ้นกับทองมักขยับน้อยตอนประกาศ เพราะไม่มีเรื่องให้แปลกใจ ช่วงแถลงข่าวหลังจากนั้นอาจสำคัญกว่า',
        'เมื่อผลออกมาอย่างที่คิด หุ้นกับทองก็อาจนิ่ง ๆ ความสนใจมักย้ายไปที่มุมมองดอกเบี้ยข้างหน้า',
      ],
    },
    low: {
      ...BOTH_UP,
      bodies: [
        'ดอกเบี้ยมีโอกาสลงเร็วขึ้น แบบนี้มักหนุนทั้งหุ้นและทอง',
        'หุ้นกับทองมักได้แรงหนุนทั้งคู่ เพราะต้นทุนกู้ยืมอาจถูกลง และเงินฝากดูน่าสนใจน้อยลง',
        'ถ้า Fed ส่งสัญญาณว่าพร้อมช่วยเศรษฐกิจ คนก็กล้ารับความเสี่ยงมากขึ้น ทั้งหุ้นและทองจึงมักได้แรงหนุน',
      ],
    },
  },
};

export const OUTLOOK_DISCLAIMER_TH =
  'เป็นแนวโน้มทั่วไป ไม่ใช่คำแนะนำการลงทุน ตลาดอาจตอบสนองต่างออกไป';

export interface OutlookCaseView {
  id: ForecastCase;
  titleTh: string;
  stocks: Lean;
  gold: Lean;
  bodyTh: string;
}

export interface ReleaseOutlook {
  headingTh: string;
  /** Where the forecast sits against the previous number, or why there is none. */
  introTh: string | null;
  /** Three before the release, one after it, none when the outcome cannot be placed. */
  cases: OutlookCaseView[];
}

/** What the page is handed for one release: its numbers, and what they tend to mean. */
export type ReleaseView = ReleaseFigureView & { outlook: ReleaseOutlook | null };

const CASES: readonly ForecastCase[] = ['high', 'near', 'low'];
const BEFORE_TH = 'ก่อนตัวเลขออก';
const AFTER_TH = 'ตัวเลขแบบนี้มัก...';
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
): ReleaseOutlook | null {
  const copy = OUTLOOK_COPY[event.kind];
  if (!copy) return null;
  const phrasing = phrasingIndex(event);
  const caseView = (id: ForecastCase, titleTh: string): OutlookCaseView => ({
    id, titleTh, stocks: copy[id].stocks, gold: copy[id].gold, bodyTh: copy[id].bodies[phrasing],
  });

  if (row && row.actual !== null) {
    const result = compareWithForecast(event.kind, row);
    return result
      ? { headingTh: AFTER_TH, introTh: null, cases: [caseView(result.id, result.labelTh)] }
      : {
        headingTh: RESULT_TH,
        introTh: 'ไม่มีตัวเลขคาดการณ์ จึงบอกไม่ได้ว่าสูงหรือต่ำกว่าคาด',
        cases: [],
      };
  }

  const sinceRelease = new Date(now).valueOf() - Date.parse(event.at);
  if (sinceRelease >= 0) {
    if (sinceRelease < WAIT_MS) return { headingTh: RESULT_TH, introTh: 'รอตัวเลขอัปเดต', cases: [] };
    return sourceAnswered
      ? { headingTh: RESULT_TH, introTh: 'แหล่งข้อมูลไม่มีตัวเลขจริงของงวดนี้', cases: [] }
      : null;
  }

  const titles = caseTitles(event.kind, row);
  return {
    headingTh: BEFORE_TH,
    introTh: row === null || row.forecast === null
      ? 'ยังไม่มีตัวเลขคาดการณ์จากแหล่งข้อมูล จึงอธิบายแบบกว้าง ๆ'
      : openingTh(row, row.forecast, phrasing),
    cases: CASES.map((id) => caseView(id, titles[id])),
  };
}

function caseTitles(kind: MarketEventKind, row: ReleaseRow | null): Record<ForecastCase, string> {
  if (kind === 'FOMC') {
    return {
      high: 'เข้มงวดกว่าที่ตลาดคิด', near: 'ใกล้เคียงที่ตลาดคิด', low: 'ผ่อนคลายกว่าที่ตลาดคิด',
    };
  }
  const band = NEAR_BANDS[kind];
  if (!row || row.forecast === null) {
    return {
      high: 'สูงกว่าที่ตลาดคาด',
      near: band ? 'ใกล้เคียงที่ตลาดคาด' : 'เท่ากับที่ตลาดคาด',
      low: 'ต่ำกว่าที่ตลาดคาด',
    };
  }
  const print = (value: number) => formatReleaseValue(value, row);
  const middle = displayValue(row.forecast, row);
  if (!band || band.multiplier !== row.multiplier) {
    return { high: `สูงกว่า ${print(middle)}`, near: `เท่ากับ ${print(middle)}`, low: `ต่ำกว่า ${print(middle)}` };
  }
  const top = print(middle + band.size);
  const bottom = print(middle - band.size);
  // A hyphen beside a minus sign is unreadable: "−19K-31K".
  const joiner = middle - band.size < 0 ? ' ถึง ' : '-';
  return {
    high: `สูงกว่า ${top}`,
    near: `ใกล้ ${print(middle)} (${bottom}${joiner}${top})`,
    low: `ต่ำกว่า ${bottom}`,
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
    `ตลาดคาด ${forecast} ${up ? 'เพิ่ม' : 'ลด'}จากครั้งก่อนที่ ${previous}`,
    `ครั้งก่อนอยู่ที่ ${previous} ตลาดมองว่าจะ${up ? 'เพิ่ม' : 'ลด'}เป็น ${forecast}`,
    `ตัวเลขที่ตลาดรอดูคือ ${forecast} ${up ? 'สูง' : 'ต่ำ'}กว่าครั้งก่อนซึ่งอยู่ที่ ${previous}`,
  ][phrasing];
}

/** One warning per instant that carries several releases, once a lean is on screen. */
export function sameTimeNotesTh(
  events: readonly MarketEvent[],
  releases: Readonly<Record<string, ReleaseView>>,
): string[] {
  const byInstant = new Map<string, MarketEvent[]>();
  for (const event of events) {
    if (!releases[event.id]?.outlook) continue;
    byInstant.set(event.at, [...(byInstant.get(event.at) ?? []), event]);
  }
  return [...byInstant.values()]
    .filter((group) => group.length > 1
      && group.some((event) => (releases[event.id].outlook?.cases.length ?? 0) > 0))
    .map((group) => {
      const names = group.map((event) => (event.kind === 'JOBLESS_CLAIMS' ? 'ยอดว่างงาน' : event.kind));
      const last = names.pop();
      return `${names.join(', ')} กับ ${last} ออกเวลาเดียวกัน ผลอาจหักล้างกัน`;
    });
}
