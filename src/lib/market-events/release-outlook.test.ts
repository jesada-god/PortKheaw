import { describe, expect, it } from 'vitest';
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
  OUTLOOK_COPY,
  OUTLOOK_DISCLAIMER_TH,
  phrasingIndex,
  sameTimeNotesTh,
  type Lean,
  type ReleaseView,
} from './release-outlook';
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
  JOBLESS_CLAIMS: eventOf('jobless-claims-2026-12-24'),
};
const KINDS = Object.keys(EVENT) as MarketEventKind[];

function rowFor(kind: MarketEventKind, over: Partial<ReleaseRow> = {}): ReleaseRow {
  const thousands = kind === 'NFP' || kind === 'JOBLESS_CLAIMS';
  return {
    eventId: RELEASE_SERIES[kind]!.eventId,
    utcDay: utcDayOf(EVENT[kind].at),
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
  buildReleaseOutlook(EVENT[kind], rowFor(kind, over), shifted(kind, hours), true);

describe('the direction of every kind', () => {
  const NEAR = ['มักขยับน้อย', 'มักขยับน้อย'];
  const EXPECTED: Record<MarketEventKind, [string[], string[]]> = {
    CPI: [['มักกด', 'มักกด'], ['มักหนุน', 'มักหนุน']],
    PPI: [['มักกด', 'มักกด'], ['มักหนุน', 'มักหนุน']],
    PCE: [['มักกด', 'มักกด'], ['มักหนุน', 'มักหนุน']],
    FOMC: [['มักกด', 'มักกด'], ['มักหนุน', 'มักหนุน']],
    NFP: [['ไปได้สองทาง', 'มักกด'], ['ไปได้สองทาง', 'มักหนุน']],
    GDP: [['ไปได้สองทาง', 'มักกด'], ['ไปได้สองทาง', 'มักหนุน']],
    // Inverted: many claims is a weak labour market.
    JOBLESS_CLAIMS: [['ไปได้สองทาง', 'มักหนุน'], ['ไปได้สองทาง', 'มักกด']],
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

const EVERY_CASE = KINDS.flatMap((kind) =>
  Object.entries(OUTLOOK_COPY[kind]!).map(([id, copy]) => ({ kind, id, copy })));

describe('every sentence', () => {
  /*
   * A sentence names stocks and gold in different clauses, so the direction is
   * read from the clause around each asset, not from the sentence as a whole.
   */
  const GOLD: Record<Lean, RegExp> = {
    'มักหนุน': /ทอง[^ ]*มักได้แรงหนุน|มักหนุนทั้งหุ้นและทอง/,
    'มักกด': /ทองมักโดนกด|ทองมักเสีย|กดทอง|มักกดทั้งหุ้นและทอง|แรงกดต่อทั้งหุ้นและทอง/,
    'มักขยับน้อย': /ทองอาจขยับไม่มาก|ทองมักขยับน้อย|ทองก็อาจนิ่ง/,
    'ไปได้สองทาง': /$^/,
  };
  const STOCKS: Record<Lean, RegExp> = {
    'มักหนุน': /มักหนุนทั้งหุ้นและทอง|หุ้นกับทองมักได้แรงหนุนทั้งคู่|ทั้งหุ้นและทองจึงมักได้แรงหนุน/,
    'มักกด': /กดทั้งหุ้นและทอง|หุ้นกับทองมักโดนกดทั้งคู่|แรงกดต่อทั้งหุ้นและทอง/,
    'มักขยับน้อย': /หุ้นและทองอาจขยับไม่มาก|หุ้นกับทองมักขยับน้อย|หุ้นกับทองก็อาจนิ่ง/,
    'ไปได้สองทาง': /หุ้น.*(สองทาง|หรือ|แต่|ชั่งระหว่าง|ปนกัน|แรงหนุนและแรงถ่วง)|(หรือ|แต่).*หุ้น/,
  };

  it.each(EVERY_CASE)('$kind $id agrees with its chips in all three phrasings', ({ copy }) => {
    for (const body of copy.bodies) {
      expect(body).toMatch(GOLD[copy.gold]);
      expect(body).toMatch(STOCKS[copy.stocks]);
      if (copy.gold === 'มักหนุน') expect(body).not.toMatch(GOLD['มักกด']);
      if (copy.gold === 'มักกด') expect(body).not.toMatch(GOLD['มักหนุน']);
    }
  });

  it.each(EVERY_CASE)('$kind $id has three phrasings that open differently', ({ copy }) => {
    expect(new Set(copy.bodies.map((body) => body.slice(0, 6))).size).toBe(3);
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

it('says nothing on any banned list, in any state of any release', () => {
  const banned = [
    ...NEVER_SAY, ...CARD_MUST_NOT_SAY, ...EVENT_FIGURE_MUST_NOT_SAY, ...EVENT_REACTION_MUST_NOT_SAY,
  ];
  const said: string[] = [
    OUTLOOK_DISCLAIMER_TH,
    ...EVERY_CASE.flatMap(({ copy }) => [...copy.bodies, copy.stocks, copy.gold]),
  ];
  for (const event of MARKET_EVENTS) {
    for (const hours of [-1, 1, 48]) {
      for (const forecast of [null, 3]) {
        for (const actual of [null, 1, 3, 3.1, 90]) {
          for (const previous of [null, 2, 4]) {
            const row = rowFor(event.kind, { forecast, actual, previous });
            const now = new Date(Date.parse(event.at) + hours * 3_600_000);
            const outlook = buildReleaseOutlook(event, row, now, true)!;
            said.push(outlook.headingTh, outlook.introTh ?? '', ...outlook.cases.map((item) => item.titleTh),
              toReleaseFigure(event, row, now)!.comparisonTh ?? '');
          }
        }
      }
    }
  }
  said.push(...sameTimeNotesTh([EVENT.PCE, EVENT.GDP], releasesOf(['PCE', 'GDP'])));
  const text = [...new Set(said)].join('\n');
  for (const phrase of banned) expect(text, `must not say "${phrase}"`).not.toContain(phrase);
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
    expect(outlook.headingTh).toBe('ตัวเลขแบบนี้มัก...');
    expect(outlook.cases).toHaveLength(1);
    expect(outlook.cases[0]).toMatchObject({ id, titleTh: label });
    // The label under the number is the same one, so the two cannot disagree.
    expect(toReleaseFigure(EVENT[kind], rowFor(kind, { forecast, actual }), shifted(kind, 1))?.comparisonTh)
      .toBe(label);
  });

  it('holds both edges for every one-decimal GDP forecast', () => {
    for (let tenth = -50; tenth <= 100; tenth += 1) {
      const forecast = tenth / 10;
      const idAt = (step: number) =>
        after('GDP', { forecast, actual: (tenth + step) / 10 })!.cases[0].id;
      expect([-3, -2, 2, 3].map(idAt), `forecast ${forecast}`).toEqual(['low', 'near', 'near', 'high']);
    }
  });
});

describe('before the release', () => {
  const titles = (kind: MarketEventKind, forecast: number | null) =>
    before(kind, { forecast })!.cases.map((item) => item.titleTh);

  it('puts the real numbers, and the range, in the headings', () => {
    expect(titles('JOBLESS_CLAIMS', 184)).toEqual(['สูงกว่า 189K', 'ใกล้ 184K (179K-189K)', 'ต่ำกว่า 179K']);
    expect(titles('JOBLESS_CLAIMS', 184_000)).toEqual(titles('JOBLESS_CLAIMS', 184));
    expect(titles('GDP', 4.3)).toEqual(['สูงกว่า 4.5%', 'ใกล้ 4.3% (4.1%-4.5%)', 'ต่ำกว่า 4.1%']);
    expect(titles('NFP', 6)).toEqual(['สูงกว่า 31K', 'ใกล้ 6K (−19K ถึง 31K)', 'ต่ำกว่า −19K']);
    expect(titles('PCE', 3.2)).toEqual(['สูงกว่า 3.2%', 'เท่ากับ 3.2%', 'ต่ำกว่า 3.2%']);
  });

  it('says there is no forecast, uses no number, and never borrows the previous one', () => {
    for (const kind of KINDS) {
      const outlook = before(kind, { previous: 181 })!;
      expect(outlook.introTh).toContain('ยังไม่มีตัวเลขคาดการณ์');
      expect(JSON.stringify(outlook.cases)).not.toMatch(/\d/);
    }
    expect(titles('FOMC', null)[0]).toBe('เข้มงวดกว่าที่ตลาดคิด');
  });

  it('opens with the move the market has pencilled in, against the revised number', () => {
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 181 })!.introTh).toMatch(/184K.*181K|181K.*184K/);
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 181 })!.introTh).toMatch(/เพิ่ม|สูงกว่า/);
    const down = before('JOBLESS_CLAIMS', { forecast: 184, previous: 181, revisedPrevious: 190 })!.introTh;
    expect(down).toMatch(/ลด|ต่ำกว่า/);
    expect(down).toContain('190K');
    expect(before('JOBLESS_CLAIMS', { forecast: 184, previous: 184 })!.introTh).toBeNull();
  });
});

describe('after the release', () => {
  it('cannot place a number that had no forecast', () => {
    expect(after('FOMC', { actual: 4.25, previous: 4 })).toMatchObject({
      introTh: 'ไม่มีตัวเลขคาดการณ์ จึงบอกไม่ได้ว่าสูงหรือต่ำกว่าคาด', cases: [],
    });
  });

  it('waits a day for a late number, then calls it missing', () => {
    expect(after('CPI', {}, 0)?.introTh).toBe('รอตัวเลขอัปเดต');
    expect(after('CPI', {}, 23.9)?.introTh).toBe('รอตัวเลขอัปเดต');
    expect(after('CPI', {}, 24)?.introTh).toBe('แหล่งข้อมูลไม่มีตัวเลขจริงของงวดนี้');
  });

  it('does not call it missing when the source could not be read', () => {
    expect(buildReleaseOutlook(EVENT.CPI, null, shifted('CPI', 48), false)).toBeNull();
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

describe('releases at the same instant', () => {
  it('warns once for PCE with GDP and not for releases hours apart', () => {
    expect(sameTimeNotesTh(MARKET_EVENTS, releasesOf(['PCE', 'GDP']))).toEqual([
      expect.stringMatching(/^(PCE กับ GDP|GDP กับ PCE) ออกเวลาเดียวกัน ผลอาจหักล้างกัน$/),
    ]);
    expect(sameTimeNotesTh(MARKET_EVENTS, releasesOf(['FOMC', 'CPI']))).toEqual([]);
    expect(sameTimeNotesTh(MARKET_EVENTS, releasesOf(['PCE']))).toEqual([]);
  });

  it('reaches the page through the loader', async () => {
    const load = createReleaseFigureLoader({
      fetchRows: async () => [rowFor('PCE', { actual: 3.4, forecast: 3.2 }), rowFor('GDP', { actual: 4.3, forecast: 4.3 })],
      readDurable: (_day, _age, refresh) => refresh(),
      clock: () => shifted('PCE', 1).valueOf(),
    });
    const releases = await load([EVENT.PCE.id, EVENT.GDP.id]);
    expect(releases[EVENT.PCE.id].outlook?.cases.map((item) => item.id)).toEqual(['high']);
    expect(releases[EVENT.GDP.id].outlook?.cases.map((item) => item.id)).toEqual(['near']);
    expect(sameTimeNotesTh(MARKET_EVENTS, releases)).toHaveLength(1);
  });
});
