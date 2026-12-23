import { describe, expect, it, vi } from 'vitest';
import {
  CARD_MUST_NOT_SAY,
  EVENT_FIGURE_MUST_NOT_SAY,
  EVENT_REACTION_MUST_NOT_SAY,
  NEVER_SAY,
} from '@/src/lib/presentation/banned-copy';
import { MARKET_EVENTS } from './calendar';
import { RELEASE_SERIES, toReleaseFigure, utcDayOf, type ReleaseRow } from './release-figures';
import { createReleaseFigureLoader } from './release-figures-service';
import {
  buildReleaseOutlook,
  combineLeans,
  OUTLOOK_COPY,
  OUTLOOK_DISCLAIMER_TH,
  phrasingIndex,
  sameTimeViews,
  type Lean,
  type ReleaseView,
} from './release-outlook';
import { SUMMARY_COPY, WATCH_COPY, type SummarisedKind } from './release-summary-copy';
import type { MarketEvent, MarketEventKind } from './types';

const eventOf = (id: string) => {
  const found = MARKET_EVENTS.find((event) => event.id === id);
  if (!found) throw new Error(`no ${id} in the calendar`);
  return found;
};
const EVENT: Record<MarketEventKind, MarketEvent> = {
  CPI: eventOf('cpi-2026-12-10'),
  PPI: eventOf('ppi-2026-12-15'),
  PCE: eventOf('pce-2026-12-23'),
  GDP: eventOf('gdp-2026-12-23'),
  NFP: eventOf('nfp-2026-12-04'),
  FOMC: eventOf('fomc-2026-12-09'),
  JOBLESS_CLAIMS: eventOf('jobless-claims-2026-12-23'),
};
const AFTER = '2026-12-31T00:00:00.000Z';
const KINDS = Object.keys(EVENT) as MarketEventKind[];

function rowFor(kind: MarketEventKind, over: Partial<ReleaseRow> = {}): ReleaseRow {
  const thousands = kind === 'NFP' || kind === 'JOBLESS_CLAIMS';
  return {
    eventId: RELEASE_SERIES[kind]!.eventId,
    utcDay: utcDayOf(EVENT[kind].at),
    period: null,
    unit: thousands ? 'none' : 'percent',
    multiplier: thousands ? 'thousands' : 'none',
    digits: thousands ? 0 : 1,
    actual: null, forecast: null, previous: null, revisedPrevious: null,
    ...over,
  };
}
const shifted = (kind: MarketEventKind, hours: number) =>
  new Date(Date.parse(EVENT[kind].at) + hours * 3_600_000);
const before = (kind: MarketEventKind, over?: Partial<ReleaseRow>) =>
  buildReleaseOutlook(EVENT[kind], rowFor(kind, over), shifted(kind, -1), true);
const after = (kind: MarketEventKind, over?: Partial<ReleaseRow>, hours = 1) =>
  buildReleaseOutlook(EVENT[kind], rowFor(kind, over), shifted(kind, hours), true, true);

describe('the direction of every kind', () => {
  const NEAR = ['อาจขยับน้อย', 'อาจขยับน้อย'];
  const EXPECTED: Record<MarketEventKind, [string[], string[]]> = {
    CPI: [['มีโอกาสลง', 'มีโอกาสลง'], ['มีโอกาสขึ้น', 'มีโอกาสขึ้น']],
    PPI: [['มีโอกาสลง', 'มีโอกาสลง'], ['มีโอกาสขึ้น', 'มีโอกาสขึ้น']],
    PCE: [['มีโอกาสลง', 'มีโอกาสลง'], ['มีโอกาสขึ้น', 'มีโอกาสขึ้น']],
    FOMC: [['มีโอกาสลง', 'มีโอกาสลง'], ['มีโอกาสขึ้น', 'มีโอกาสขึ้น']],
    NFP: [['ไปได้สองทาง', 'มีโอกาสลง'], ['ไปได้สองทาง', 'มีโอกาสขึ้น']],
    GDP: [['ไปได้สองทาง', 'มีโอกาสลง'], ['ไปได้สองทาง', 'มีโอกาสขึ้น']],
    // Inverted: many claims is a weak labour market.
    JOBLESS_CLAIMS: [['ไปได้สองทาง', 'มีโอกาสขึ้น'], ['ไปได้สองทาง', 'มีโอกาสลง']],
  };

  it('covers every kind the calendar has', () => {
    expect(new Set(MARKET_EVENTS.map((event) => event.kind))).toEqual(new Set(KINDS));
    expect(new Set(Object.keys(OUTLOOK_COPY))).toEqual(new Set(KINDS));
  });

  it.each(KINDS)('%s leans the approved way', (kind) => {
    const leans = before(kind)!.cases.map((item) => [item.stocks, item.gold]);
    expect(leans).toEqual([EXPECTED[kind][0], NEAR, EXPECTED[kind][1]]);
  });
});

const isSummarised = (kind: MarketEventKind): kind is SummarisedKind => kind !== 'FOMC';

const EVERY_CASE = KINDS.flatMap((kind) =>
  Object.entries(OUTLOOK_COPY[kind]!).map(([id, copy]) => ({ kind, id, copy })));

describe('every sentence', () => {
  /*
   * A sentence names stocks and gold in different clauses, so the direction is
   * read from the clause around each asset, not from the sentence as a whole.
   */
  const GOLD: Record<Lean, RegExp> = {
    'มีโอกาสขึ้น': /ทอง[^ ]*มักได้แรงหนุน|มักหนุนทั้งหุ้นและทอง/,
    'มีโอกาสลง': /ทองมักโดนกด|กดทอง|มักกดทั้งหุ้นและทอง|แรงกดต่อทั้งหุ้นและทอง/,
    'อาจขยับน้อย': /ทองอาจขยับไม่มาก|ทองมักขยับน้อย|ทองก็อาจนิ่ง/,
    'ไปได้สองทาง': /$^/,
  };
  const STOCKS: Record<Lean, RegExp> = {
    'มีโอกาสขึ้น': /มักหนุนทั้งหุ้นและทอง|หุ้นกับทองมักได้แรงหนุนทั้งคู่|ทั้งหุ้นและทองจึงมักได้แรงหนุน/,
    'มีโอกาสลง': /กดทั้งหุ้นและทอง|หุ้นกับทองมักโดนกดทั้งคู่|แรงกดต่อทั้งหุ้นและทอง/,
    'อาจขยับน้อย': /หุ้นและทองอาจขยับไม่มาก|หุ้นกับทองมักขยับน้อย|หุ้นกับทองก็อาจนิ่ง/,
    'ไปได้สองทาง': /หุ้น.*(สองทาง|หรือ|แต่|ชั่งระหว่าง)|(หรือ|แต่).*หุ้น/,
  };

  it.each(EVERY_CASE)('$kind $id agrees with its chips in all three phrasings', ({ copy }) => {
    for (const body of copy.bodies) {
      expect(body).toMatch(GOLD[copy.gold]);
      expect(body).toMatch(STOCKS[copy.stocks]);
      if (copy.gold === 'มีโอกาสขึ้น') expect(body).not.toMatch(GOLD['มีโอกาสลง']);
      if (copy.gold === 'มีโอกาสลง') expect(body).not.toMatch(GOLD['มีโอกาสขึ้น']);
    }
  });

  it.each(EVERY_CASE)('$kind $id has three phrasings that open differently', ({ copy }) => {
    expect(new Set(copy.bodies.map((body) => body.slice(0, 6))).size).toBe(3);
  });

  /*
   * Three cases are read one under the other. Swapping every word for its
   * opposite must not turn one of them into another.
   */
  it('builds the three cases of one release differently', () => {
    const pairs: Array<[string, string]> = [
      ['สูง', 'ต่ำ'], ['มาก', 'น้อย'], ['ขึ้น', 'ลง'], ['หนุน', 'กด'], ['เพิ่ม', 'ลด'], ['แข็งแรง', 'อ่อน'], ['ได้แรง', 'โดน'],
    ];
    const shape = (text: string) => pairs.reduce((shaped, [a, b]) => shaped.replaceAll(a, '~').replaceAll(b, '~'), text);
    const sharedRun = (left: string, right: string) => {
      let longest = 0;
      for (let start = 0; start < left.length; start += 1) {
        while (right.includes(left.slice(start, start + longest + 1)) && start + longest < left.length) longest += 1;
      }
      return longest;
    };
    expect(sharedRun(shape('ตัวเลขนี้ยิ่งสูงยิ่งแปลว่า'), shape('ตัวเลขนี้ยิ่งต่ำยิ่งแปลว่า'))).toBeGreaterThan(20);
    for (const kind of KINDS) {
      for (const phrasing of [0, 1, 2]) {
        const [high, near, low] = (['high', 'near', 'low'] as const)
          .map((id) => shape(OUTLOOK_COPY[kind]![id].bodies[phrasing]));
        const name = `${kind} ${phrasing}`;
        expect(new Set([high, near, low].map((text) => text.slice(0, 6))).size, name).toBe(3);
        for (const [left, right] of [[high, near], [near, low], [high, low]]) {
          expect(sharedRun(left, right), name).toBeLessThan(30);
        }
      }
    }
  });

  it('hedges, gives no advice, no odds and no price target', () => {
    for (const { copy } of EVERY_CASE) {
      for (const body of copy.bodies) {
        expect(body).toMatch(/มัก|อาจ|มีโอกาส/);
        expect(body).not.toMatch(/ควรซื้อ|ควรขาย|แนะนำ|เป้าราคา|\d|%|แน่นอน/);
      }
    }
  });
});

/**
 * The Fed raised rates on 2026-12-09, a day on which copy that hoped for a cut
 * was wrong. Every sentence must hold whichever way the Fed is going.
 */
describe('interest rates are never assumed to be heading anywhere', () => {
  const RATES_MAY_RISE = /ดอกเบี้ย[^ ]*สูงขึ้นหรืออยู่สูงนานขึ้น/;
  const PRESSURE_MAY_EASE = /แรงกดดันด้านดอกเบี้ย[^ ]*เบาลง/;
  const ASSUMES_A_PATH = new RegExp([
    '(ลด|หั่น|ตรึง|คง|เลื่อน)[^ ]{0,12}ดอกเบี้ย',
    'ขึ้นดอกเบี้ย',
    'ดอกเบี้ย(?![^ ]{0,8}เบาลง)[^ ]{0,12}(ลง|ลด)',
    'ดอกเบี้ย[^ ]{0,8}ขาขึ้น|ดอกเบี้ย[^ ]{0,8}ขาลง',
    'หวัง',
    '(ไม่|ยัง|ต้อง)[^ ]{0,8}รีบ(?!หาที่หลบภัย)',
    'Fed[^ ]{0,20}(ช่อง|ผ่อนคลาย|ใจเย็น)',
  ].join('|'));
  /** A hot number for prices or growth. Claims are inverted: many is weak. */
  const isHot = (kind: MarketEventKind, id: string) => (id === 'high') === (kind !== 'JOBLESS_CLAIMS');

  it.each([
    'คนหวังให้ลดดอกเบี้ย', 'ดอกเบี้ยอาจลดลงช้าลง', 'Fed ก็ไม่ต้องรีบลดดอกเบี้ย', 'ดอกเบี้ยอาจลงช้า',
    'Fed มีช่องให้ลดดอกเบี้ยมากขึ้น', 'ความหวังเรื่องดอกเบี้ย', 'Fed อาจต้องคงดอกเบี้ยสูงต่อ',
    'เศรษฐกิจดีจน Fed ต้องขึ้นดอกเบี้ย', 'ดอกเบี้ยมีโอกาสลงเร็วขึ้น',
  ])('would catch "%s"', (text) => {
    expect(text).toMatch(ASSUMES_A_PATH);
  });

  it('says both halves in every sentence with a direction, before and after', () => {
    const directed = [
      ...EVERY_CASE.flatMap(({ kind, id, copy }) => copy.bodies.map((text) => ({ kind, id, text }))),
      ...KINDS.filter(isSummarised).flatMap((kind) => Object.entries(SUMMARY_COPY[kind])
        .flatMap(([id, bodies]) => bodies.map((text) => ({ kind, id, text })))),
    ];
    expect(directed).toHaveLength((7 + 6) * 9);
    for (const { kind, id, text } of directed) {
      expect(text).not.toMatch(ASSUMES_A_PATH);
      if (id === 'near') continue;
      expect(text).toMatch(isHot(kind, id) ? RATES_MAY_RISE : PRESSURE_MAY_EASE);
      expect(text).not.toMatch(isHot(kind, id) ? PRESSURE_MAY_EASE : RATES_MAY_RISE);
    }
    for (const text of Object.values(WATCH_COPY).flat()) expect(text).not.toMatch(ASSUMES_A_PATH);
  });
});

it('says nothing on any banned list, in any state of any release', () => {
  const banned = [
    ...NEVER_SAY, ...CARD_MUST_NOT_SAY, ...EVENT_FIGURE_MUST_NOT_SAY, ...EVENT_REACTION_MUST_NOT_SAY,
  ];
  const said: string[] = [
    OUTLOOK_DISCLAIMER_TH,
    ...EVERY_CASE.flatMap(({ copy }) => [...copy.bodies, copy.stocks, copy.gold]),
  ];
  // Kind and phrasing decide every sentence, so one release of each pair covers them all.
  const distinct = new Map(MARKET_EVENTS.map((event) => [`${event.kind} ${phrasingIndex(event)}`, event]));
  expect(distinct.size).toBeGreaterThan(KINDS.length * 2);
  const everyState = [-1, 1, 48].flatMap((hours) => [null, 3].flatMap((forecast) =>
    [null, 1, 3, 3.1, 90].flatMap((actual) => [null, 2, 4].flatMap((previous) =>
      [true, false].map((direction) => ({ hours, direction, figures: { forecast, actual, previous } }))))));
  for (const event of distinct.values()) {
    for (const { hours, direction, figures } of everyState) {
      const row = rowFor(event.kind, figures);
      const now = new Date(Date.parse(event.at) + hours * 3_600_000);
      const outlook = buildReleaseOutlook(event, row, now, true, direction)!;
      said.push(outlook.headingTh, outlook.statusTh ?? '', outlook.introTh ?? '', outlook.revisionTh ?? '',
        outlook.summary?.bodyTh ?? '', outlook.summary?.watchTh ?? '',
        ...outlook.cases.map((item) => item.titleTh),
        toReleaseFigure(event, row, now)!.comparisonTh ?? '');
    }
  }
  said.push(...KINDS.filter(isSummarised).flatMap((kind) =>
    [...Object.values(SUMMARY_COPY[kind]).flat(), ...WATCH_COPY[kind]]));
  for (const [pce, gdp] of [[3.4, 4.3], [3.2, 4.3], [3.4, 5], [3, 5], [3.4, 3], [3, 3]]) {
    said.push(...sameTimeViews(MARKET_EVENTS, pair(pce, gdp)).flatMap((view) =>
      [view.overall!.headingTh, view.overall!.bodyTh]));
  }
  said.push(...sameTimeViews(MARKET_EVENTS, releasesOf(['PCE', 'GDP'])).map((view) => view.noteTh ?? ''));
  const text = [...new Set(said)].join('\n');
  for (const phrase of banned) expect(text, `must not say "${phrase}"`).not.toContain(phrase);
  // The forecast is biquote's own. Calling it the market's would be untrue.
  expect(text).not.toMatch(/ตลาด(คาด|มอง|รอ|ประเมิน)|มองกันไว้/);
  // The number is Core PCE, so "PCE" alone names something else.
  expect(text).toContain('Core PCE');
  expect(text.replaceAll('Core PCE', '')).not.toContain('PCE');
});

describe('near the forecast', () => {
  it.each([
    ['JOBLESS_CLAIMS', 184, 178, 'low', 'ต่ำกว่าคาด'],
    ['JOBLESS_CLAIMS', 184, 179, 'near', 'ต่ำกว่าคาดเล็กน้อย'],
    ['JOBLESS_CLAIMS', 184, 184, 'near', 'ตามคาด'],
    ['JOBLESS_CLAIMS', 184, 185, 'near', 'สูงกว่าคาดเล็กน้อย'],
    ['JOBLESS_CLAIMS', 184, 189, 'near', 'สูงกว่าคาดเล็กน้อย'],
    ['JOBLESS_CLAIMS', 184, 190, 'high', 'สูงกว่าคาด'],
    // The same release sent as full headcounts.
    ['JOBLESS_CLAIMS', 184_000, 189_000, 'near', 'สูงกว่าคาดเล็กน้อย'],
    ['JOBLESS_CLAIMS', 184_000, 190_000, 'high', 'สูงกว่าคาด'],
    ['NFP', 37, 11, 'low', 'ต่ำกว่าคาด'],
    ['NFP', 37, 12, 'near', 'ต่ำกว่าคาดเล็กน้อย'],
    ['NFP', 37, 62, 'near', 'สูงกว่าคาดเล็กน้อย'],
    ['NFP', 37, 63, 'high', 'สูงกว่าคาด'],
    ['NFP', 10, -15, 'near', 'ต่ำกว่าคาดเล็กน้อย'],
    ['GDP', 4.3, 4, 'low', 'ต่ำกว่าคาด'],
    ['GDP', 4.3, 4.1, 'near', 'ต่ำกว่าคาดเล็กน้อย'],
    ['GDP', 4.3, 4.3, 'near', 'ตามคาด'],
    ['GDP', 4.3, 4.5, 'near', 'สูงกว่าคาดเล็กน้อย'],
    ['GDP', 4.3, 4.6, 'high', 'สูงกว่าคาด'],
    ['GDP', 0.1, -0.1, 'near', 'ต่ำกว่าคาดเล็กน้อย'],
    ['CPI', 3.2, 3.1, 'low', 'ต่ำกว่าคาด'],
    ['CPI', 3.2, 3.2, 'near', 'ตามคาด'],
    ['CPI', 3.2, 3.3, 'high', 'สูงกว่าคาด'],
    ['PCE', 3.2, 3.3, 'high', 'สูงกว่าคาด'],
    ['PPI', 0, -0.1, 'low', 'ต่ำกว่าคาด'],
    ['PPI', 0, 0, 'near', 'ตามคาด'],
  ] as const)('%s forecast %s, actual %s → %s, %s', (kind, forecast, actual, id, label) => {
    const outlook = after(kind, { forecast, actual })!;
    expect(outlook.cases).toEqual([]);
    expect(outlook.summary?.resultTh).toBe(label);
    expect(outlook.headingTh.startsWith(label)).toBe(true);
    const { stocks, gold } = OUTLOOK_COPY[kind]![id];
    expect(outlook.summary).toMatchObject({ stocks, gold });
    // The label under the number is the same one, so the two cannot disagree.
    expect(toReleaseFigure(EVENT[kind], rowFor(kind, { forecast, actual }), shifted(kind, 1))?.comparisonTh)
      .toBe(label);
  });

  it('holds both edges for every one-decimal GDP forecast', () => {
    for (let tenth = -50; tenth <= 100; tenth += 1) {
      const forecast = tenth / 10;
      const idAt = (step: number) =>
        after('GDP', { forecast, actual: (tenth + step) / 10 })!.summary!.resultTh;
      expect([-3, -2, 2, 3].map(idAt), `forecast ${forecast}`)
        .toEqual(['ต่ำกว่าคาด', 'ต่ำกว่าคาดเล็กน้อย', 'สูงกว่าคาดเล็กน้อย', 'สูงกว่าคาด']);
    }
  });
});

describe('before the release', () => {
  const titles = (kind: MarketEventKind, forecast: number | null) =>
    before(kind, { forecast })!.cases.map((item) => item.titleTh);

  it('puts the real numbers, and the range, in the headings', () => {
    expect(before('PCE', { forecast: 3.2 })!.headingTh).toBe('ถ้าตัวเลขออกมา...');
    expect(titles('JOBLESS_CLAIMS', 184)).toEqual([
      'สูงกว่าคาด (มากกว่า 189K)', 'ใกล้เคียงคาด (179K-189K)', 'ต่ำกว่าคาด (น้อยกว่า 179K)',
    ]);
    expect(titles('JOBLESS_CLAIMS', 184_000)).toEqual(titles('JOBLESS_CLAIMS', 184));
    expect(titles('GDP', 4.3)[1]).toBe('ใกล้เคียงคาด (4.1%-4.5%)');
    expect(titles('NFP', 6)[1]).toBe('ใกล้เคียงคาด (−19K ถึง 31K)');
    expect(titles('PCE', 3.2)).toEqual(['สูงกว่าคาด (มากกว่า 3.2%)', 'ตามคาด (3.2%)', 'ต่ำกว่าคาด (น้อยกว่า 3.2%)']);
  });

  it('says there is no forecast, uses no number, and never borrows the previous one', () => {
    for (const kind of KINDS) {
      const outlook = before(kind, { previous: 181 })!;
      expect(outlook.introTh).toContain('ยังไม่มีตัวเลขคาดการณ์');
      expect(JSON.stringify(outlook.cases)).not.toMatch(/\d/);
    }
    expect(titles('FOMC', null)[0]).toBe('เข้มงวดกว่าที่ตลาดคิด');
  });

  it('opens with the move the forecast implies, against the revised number', () => {
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 181 })!.introTh).toMatch(/184K.*181K|181K.*184K/);
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 181 })!.introTh).toMatch(/เพิ่ม|สูงกว่า/);
    const down = before('JOBLESS_CLAIMS', { forecast: 184, previous: 181, revisedPrevious: 190 })!.introTh;
    expect(down).toMatch(/ลด|ต่ำกว่า/);
    expect(down).toContain('190K');
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 184 })!.introTh).toBeNull();
  });
});

describe('after the release', () => {
  const OUTCOMES = KINDS.filter(isSummarised).flatMap((kind) => {
    const forecast = { NFP: 37, JOBLESS_CLAIMS: 184, GDP: 4.3, CPI: 3.2, PCE: 3.2, PPI: 0.3 }[kind];
    const step = kind === 'NFP' || kind === 'JOBLESS_CLAIMS' ? 40 : 1;
    return (['high', 'near', 'low'] as const).map((id) => (
      { kind, id, forecast, actual: forecast + { high: step, near: 0, low: -step }[id] }));
  });
  const LEANS: Lean[] = ['มีโอกาสขึ้น', 'มีโอกาสลง', 'ไปได้สองทาง', 'อาจขยับน้อย'];

  it.each(OUTCOMES)('$kind $id: headline, chips and body agree in every phrasing', ({ kind, id, forecast, actual }) => {
    const { stocks, gold } = OUTLOOK_COPY[kind]![id];
    const { headingTh } = after(kind, { forecast, actual })!;
    const absent = LEANS.filter((lean) => lean !== stocks && lean !== gold);
    const both = { 'มีโอกาสลง': 'ซึ่งมักกดทั้งหุ้นและทอง', 'มีโอกาสขึ้น': 'ซึ่งมักหนุนทั้งหุ้นและทอง' };
    for (const said of [headingTh, ...SUMMARY_COPY[kind][id]]) {
      // The owner's own wording for the two cases where both assets lean one way.
      const text = Object.entries(both).reduce((all, [lean, clause]) => all.replace(clause, `หุ้นและทอง${lean}`), said);
      expect(text).toContain(stocks);
      expect(text).toContain(gold);
      for (const lean of absent) expect(text, lean).not.toContain(lean);
      // Which asset gets which: the lean follows its own asset's name.
      if (stocks !== gold) {
        expect(text).toMatch(new RegExp(`ทอง(จึง)?${gold}`));
        expect(text).toMatch(new RegExp(`หุ้น(ยัง)?${stocks}`));
      } else {
        expect(text).toMatch(/หุ้นและทอง/);
      }
    }
  });

  it('gives both sides wherever stocks could go either way', () => {
    for (const { kind, id } of OUTCOMES) {
      if (OUTLOOK_COPY[kind]![id].stocks !== 'ไปได้สองทาง') continue;
      for (const body of SUMMARY_COPY[kind][id]) expect(body).toMatch(/ด้านหนึ่ง.*อีกด้าน|เพราะ.*หรือ|คืออาจขึ้น.*หรือลง/);
    }
  });

  it('writes three real phrasings, states both numbers, and reuses nothing from before', () => {
    const earlier = EVERY_CASE.flatMap(({ copy }) => [...copy.bodies]);
    for (const { kind, id } of OUTCOMES) {
      const bodies = SUMMARY_COPY[kind][id];
      expect(new Set(bodies.map((body) => body.slice(0, 5))).size, `${kind} ${id}`).toBe(3);
      for (const body of bodies) {
        expect(body).toContain('{a}');
        expect(body).toMatch(id === 'near' ? /\{near\}/ : /\{f\}/);
        expect(body).toMatch(/มีโอกาส|มัก|อาจ/);
        expect(body).not.toMatch(/ถ้าตัวเลขออกมา|ควรซื้อ|ควรขาย|แน่นอน|(หุ้น|ทอง)(ขึ้น|ลง|ร่วง|พุ่ง)(แล้ว|ไปแล้ว)/);
        for (const sentence of earlier) expect(body).not.toContain(sentence);
      }
    }
  });

  it('fills in every placeholder', () => {
    for (const event of MARKET_EVENTS) {
      for (const actual of [100, 150, 180, 184, 187, 230]) {
        const row = rowFor(event.kind, { actual, forecast: 184 });
        expect(JSON.stringify(buildReleaseOutlook(event, row, AFTER, true, true))).not.toMatch(/[^,:[]\{\w|undefined|NaN/);
      }
    }
  });

  it.each([
    ['JOBLESS_CLAIMS', 192, 184, 'สูงกว่าคาด 8K: ทองมีโอกาสขึ้น หุ้นยังไปได้สองทาง'],
    ['JOBLESS_CLAIMS', 192_000, 184_000, 'สูงกว่าคาด 8K: ทองมีโอกาสขึ้น หุ้นยังไปได้สองทาง'],
    ['JOBLESS_CLAIMS', 170, 184, 'ต่ำกว่าคาด 14K: ทองมีโอกาสลง หุ้นยังไปได้สองทาง'],
    ['JOBLESS_CLAIMS', 185, 184, 'สูงกว่าคาดเล็กน้อย 1K: หุ้นและทองอาจขยับน้อย'],
    ['NFP', -6, 37, 'ต่ำกว่าคาด 43K: ทองมีโอกาสขึ้น หุ้นยังไปได้สองทาง'],
    ['PCE', 3.4, 3.2, 'สูงกว่าคาด 0.2 จุดเปอร์เซ็นต์: หุ้นและทองมีโอกาสลง'],
    ['PPI', -0.1, 0.4, 'ต่ำกว่าคาด 0.5 จุดเปอร์เซ็นต์: หุ้นและทองมีโอกาสขึ้น'],
    ['GDP', 4.3, 4.3, 'ตามคาด: หุ้นและทองอาจขยับน้อย'],
  ] as const)('%s %s against %s reads "%s"', (kind, actual, forecast, headline) => {
    expect(after(kind, { actual, forecast })!.headingTh).toBe(headline);
  });

  it('reads the way the owner wrote it for Core PCE', () => {
    const [first] = SUMMARY_COPY.PCE.high;
    expect(first.replace('{a}', '3.4%').replace('{f}', '3.2%')).toBe(
      'Core PCE ออกมา 3.4% สูงกว่าคาดการณ์ 3.2% แปลว่าเงินเฟ้อยังลงยาก ดอกเบี้ยจึงอาจสูงขึ้นหรืออยู่สูงนานขึ้น ซึ่งมักกดทั้งหุ้นและทอง',
    );
  });

  it('reports a revision only when both numbers are known and differ', () => {
    const revision = (previous: number | null, revisedPrevious: number | null) =>
      after('JOBLESS_CLAIMS', { actual: 192, forecast: 184, previous, revisedPrevious })!.revisionTh;
    expect(revision(181, 183)).toBe('ครั้งก่อนถูกปรับจาก 181K เป็น 183K');
    expect(revision(181, null)).toBeNull();
    expect(revision(null, 183)).toBeNull();
    expect(revision(181, 181)).toBeNull();
  });

  it('draws no direction without a forecast, and none from a rate alone', () => {
    const intro = (kind: MarketEventKind, over: Partial<ReleaseRow>) => {
      const outlook = after(kind, over)!;
      expect(outlook).toMatchObject({ summary: null, cases: [] });
      expect(JSON.stringify(outlook)).not.toMatch(/หุ้น|ทอง/);
      return outlook.introTh;
    };
    expect(intro('FOMC', { actual: 4.25, previous: 4 })).toMatch(/เพิ่มจากครั้งก่อน.*ไม่มีตัวเลขคาดการณ์ให้เทียบ/);
    expect(intro('CPI', { actual: 3, previous: 3.7 })).toContain('ลดจากครั้งก่อนที่ 3.7%');
    expect(intro('CPI', { actual: 3.7, previous: 3.7 })).toContain('เท่ากับครั้งก่อน');
    expect(intro('CPI', { actual: 3.7 })).toContain('ไม่มีตัวเลขครั้งก่อนให้เทียบ');
    expect(intro('FOMC', { actual: 4.25, previous: 4, forecast: 4 })).not.toContain('ไม่มีตัวเลขคาดการณ์');
  });

  it('keeps the three cases for a day while a late number is awaited', () => {
    for (const hours of [0, 23.9]) {
      const outlook = after('CPI', { forecast: 3.2 }, hours)!;
      expect(outlook.statusTh).toBe('รอตัวเลขอัปเดต');
      expect(outlook.cases).toHaveLength(3);
    }
    expect(before('CPI', { forecast: 3.2 })!.statusTh).toBeNull();
    expect(after('CPI', {}, 24)).toMatchObject({ introTh: 'แหล่งข้อมูลไม่มีตัวเลขจริงของงวดนี้', cases: [] });
  });

  it('does not call it missing when the source could not be read', () => {
    expect(buildReleaseOutlook(EVENT.CPI, null, shifted('CPI', 48), false)).toBeNull();
  });
});

describe('with the direction flag off, which is the default', () => {
  const off = (kind: MarketEventKind, over: Partial<ReleaseRow>, hours = 1) =>
    buildReleaseOutlook(EVENT[kind], rowFor(kind, over), shifted(kind, hours), true)!;

  it.each([
    ['PCE', { actual: 3.4, forecast: 3.2, previous: 3.3 }, 'สูงกว่าคาด 0.2 จุดเปอร์เซ็นต์',
      'Core PCE ออกมา 3.4% สูงกว่าคาดการณ์ 3.2% และสูงกว่าครั้งก่อนที่ 3.3%'],
    ['GDP', { actual: 4.3, forecast: 4.3, previous: 4.3 }, 'ตามคาด',
      'GDP ออกมา 4.3% เท่ากับคาดการณ์ 4.3% และเท่ากับครั้งก่อนที่ 4.3%'],
    ['JOBLESS_CLAIMS', { actual: 180, forecast: 184, previous: 181, revisedPrevious: 179 }, 'ต่ำกว่าคาดเล็กน้อย 4K',
      'ยอดขอรับสวัสดิการว่างงานออกมา 180K ต่ำกว่าคาดการณ์ 184K และสูงกว่าครั้งก่อนที่ 179K'],
    ['PPI', { actual: 0, forecast: 0.4 }, 'ต่ำกว่าคาด 0.4 จุดเปอร์เซ็นต์',
      'เงินเฟ้อฝั่งผู้ผลิตออกมา 0.0% ต่ำกว่าคาดการณ์ 0.4%'],
  ] as const)('%s states the comparison and stops', (kind, over, heading, intro) => {
    const outlook = off(kind, over);
    expect(outlook).toMatchObject({ headingTh: heading, introTh: intro, summary: null, cases: [] });
    expect(JSON.stringify(outlook)).not.toMatch(/หุ้น|ทอง|มัก|อาจ|มีโอกาส/);
  });

  it('keeps the revision, and the three cases before the number', () => {
    expect(off('NFP', { actual: -6, forecast: 37, previous: 165, revisedPrevious: 144 }).revisionTh)
      .toBe('ครั้งก่อนถูกปรับจาก 165K เป็น 144K');
    expect(off('PCE', { forecast: 3.2 }, -1).cases).toHaveLength(3);
    expect(off('PCE', { forecast: 3.2 }, 1)).toMatchObject({ statusTh: 'รอตัวเลขอัปเดต' });
    expect(off('PCE', { forecast: 3.2 }, 1).cases).toHaveLength(3);
  });

  it('draws no combined picture either', () => {
    const releases = Object.fromEntries((['PCE', 'GDP'] as const).map((kind) => {
      const over = { actual: 3.4, forecast: 3.2 };
      return [EVENT[kind].id, { ...toReleaseFigure(EVENT[kind], rowFor(kind, over), AFTER)!, outlook: off(kind, over) }];
    }));
    expect(sameTimeViews(MARKET_EVENTS, releases)).toEqual([]);
  });

  it('is what the page gets unless the flag says otherwise', async () => {
    const loadWith = async (flag: string | undefined) => {
      vi.stubEnv('MARKET_EVENTS_RESULT_DIRECTION', flag);
      const load = createReleaseFigureLoader({
        fetchRows: async () => [rowFor('PCE', { actual: 3.4, forecast: 3.2 })],
        readDurable: (_day, _age, refresh) => refresh(),
        clock: () => Date.parse(AFTER),
      });
      const view = (await load([EVENT.PCE.id]))[EVENT.PCE.id];
      vi.unstubAllEnvs();
      expect(view.comparisonTh).toBe('สูงกว่าคาด');
      return view.outlook!.summary;
    };
    expect(await loadWith(undefined)).toBeNull();
    expect(await loadWith('false')).toBeNull();
    expect(await loadWith('true')).toMatchObject({ stocks: 'มีโอกาสลง', gold: 'มีโอกาสลง' });
  });
});

describe('the phrasing', () => {
  it('is the same on every refresh', () => {
    const at = (hours: number) =>
      buildReleaseOutlook(EVENT.PCE, rowFor('PCE', { forecast: 3.2 }), shifted('PCE', hours), true);
    expect(at(-1)).toEqual(at(-48));
  });

  it('differs between consecutive releases of one kind, across the shipped calendar', () => {
    for (const kind of KINDS) {
      const picks = MARKET_EVENTS.filter((event) => event.kind === kind).map(phrasingIndex);
      picks.slice(1).forEach((pick, index) => expect(pick, `${kind} #${index + 1}`).not.toBe(picks[index]));
    }
  });
});

function releasesOf(kinds: MarketEventKind[], over: Partial<ReleaseRow> = { forecast: 3 }) {
  return Object.fromEntries(kinds.map((kind) => {
    const view = toReleaseFigure(EVENT[kind], rowFor(kind, over), shifted(kind, -1))!;
    return [EVENT[kind].id, { ...view, outlook: before(kind, over) } satisfies ReleaseView];
  }));
}

function pair(pce: number | null, gdp: number | null, forecast: number | null = 4.3): Record<string, ReleaseView> {
  const view = (kind: 'PCE' | 'GDP', over: Partial<ReleaseRow>) => {
    const row = rowFor(kind, over);
    return { ...toReleaseFigure(EVENT[kind], row, AFTER)!, outlook: after(kind, over) };
  };
  return {
    [EVENT.PCE.id]: view('PCE', { actual: pce, forecast: 3.2 }),
    [EVENT.GDP.id]: view('GDP', { actual: gdp, forecast }),
  };
}

describe('releases at the same instant', () => {
  const only = (releases: Record<string, ReleaseView>) => {
    const views = sameTimeViews(MARKET_EVENTS, releases);
    expect(views).toHaveLength(1);
    return views[0];
  };

  it.each([
    [['อาจขยับน้อย', 'อาจขยับน้อย'], 'อาจขยับน้อย'],
    [['มีโอกาสลง', 'อาจขยับน้อย'], 'มีโอกาสลง'],
    [['มีโอกาสขึ้น', 'มีโอกาสขึ้น'], 'มีโอกาสขึ้น'],
    [['มีโอกาสขึ้น', 'มีโอกาสลง'], 'ไปได้สองทาง'],
    [['มีโอกาสลง', 'ไปได้สองทาง'], 'ไปได้สองทาง'],
    [['ไปได้สองทาง', 'อาจขยับน้อย'], 'ไปได้สองทาง'],
    [['มีโอกาสลง', 'มีโอกาสลง', 'มีโอกาสขึ้น'], 'ไปได้สองทาง'],
  ] as Array<[Lean[], Lean]>)('%j combine to %s, in any order', (leans, expected) => {
    expect(combineLeans(leans)).toBe(expected);
    expect(combineLeans([...leans].reverse())).toBe(expected);
  });

  it.each([
    // [PCE vs 3.2, GDP vs 4.3, stocks, gold, what it is put down to]
    [3.4, 4.3, 'มีโอกาสลง', 'มีโอกาสลง', 'Core PCE สูงกว่าคาด ส่วน GDP ตามคาด ภาพรวมจึงเอนไปทาง Core PCE'],
    [3.2, 3, 'ไปได้สองทาง', 'มีโอกาสขึ้น', 'ภาพรวมจึงเอนไปทาง GDP'],
    [3.4, 5, 'ไปได้สองทาง', 'มีโอกาสลง', 'ฝั่งทองมีโอกาสลง เพราะ Core PCE กับ GDP ให้ภาพเดียวกัน'],
    [3, 5, 'ไปได้สองทาง', 'ไปได้สองทาง', 'เพราะ Core PCE เอนไปทางขึ้น แต่ GDP เอนไปทางลง'],
    [3.2, 4.3, 'อาจขยับน้อย', 'อาจขยับน้อย', 'ตามคาดเหมือนกัน'],
  ] as const)('PCE %s with GDP %s: stocks %s, gold %s', (pce, gdp, stocks, gold, reason) => {
    const { noteTh, overall } = only(pair(pce, gdp));
    expect(noteTh).toBeNull();
    expect(overall).toMatchObject({ stocks, gold });
    expect(overall!.headingTh).toContain(stocks);
    expect(overall!.headingTh).toContain(gold);
    expect(overall!.bodyTh).toContain(reason);
  });

  it('only warns while one is still out, or has no forecast to be held to', () => {
    for (const releases of [releasesOf(['PCE', 'GDP']), pair(3.4, null), pair(3.4, 4.3, null)]) {
      expect(only(releases)).toEqual({ noteTh: 'Core PCE กับ GDP ออกเวลาเดียวกัน ผลอาจหักล้างกัน', overall: null });
    }
    const unread = pair(3.4, 4.3);
    unread[EVENT.GDP.id].outlook = null;
    expect(only(unread).overall).toBeNull();
  });

  it('leaves releases hours apart, and lone ones, alone', () => {
    expect(sameTimeViews(MARKET_EVENTS, releasesOf(['FOMC', 'CPI']))).toEqual([]);
    expect(sameTimeViews(MARKET_EVENTS, releasesOf(['PCE']))).toEqual([]);
  });
});

it('turns from the three cases into one summary when the number arrives', async () => {
  const release = Date.parse(EVENT.JOBLESS_CLAIMS.at);
  let now = release - 60_000;
  let actual: number | null = null;
  const load = createReleaseFigureLoader({
    fetchRows: async () => [rowFor('JOBLESS_CLAIMS', { actual, forecast: 184, previous: 181 })],
    readDurable: (_day, _age, refresh) => refresh(),
    clock: () => now,
    resultDirection: () => true,
  });
  const outlook = async () => (await load([EVENT.JOBLESS_CLAIMS.id]))[EVENT.JOBLESS_CLAIMS.id].outlook!;
  expect(await outlook()).toMatchObject({ statusTh: null, summary: null });
  now = release;
  expect((await outlook()).statusTh).toBe('รอตัวเลขอัปเดต');
  expect((await outlook()).cases).toHaveLength(3);
  actual = 192;
  now = release + 61_000;
  expect(await outlook()).toMatchObject({
    headingTh: 'สูงกว่าคาด 8K: ทองมีโอกาสขึ้น หุ้นยังไปได้สองทาง', statusTh: null, cases: [],
  });
});
