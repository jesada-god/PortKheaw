// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ValuationResult, ValuationView } from '@/src/lib/valuation/types';
import { PriceDisplayProvider, createPriceDisplay } from '../price-display';
import { FairValueSection } from './FairValueSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const statement = { periodEnd: '2026-09-30', filedAt: '2026-10-28', form: '10-Q' };
const result: Extract<ValuationResult, { status: 'available' }> = {
  status: 'available', modelVersion: 'test', date: '2026-12-24', price: 100, value: 120, statement, tunedWeights: false,
  methods: [{ id: 'dcf', value: 130, weight: 0.4, baseWeight: 0.4 }, { id: 'own-pe', value: 115, weight: 0.4, baseWeight: 0.4 }, { id: 'sector-pe', value: 110, weight: 0.2, baseWeight: 0.2 }],
  reasons: [{ id: 'dcf', growth: 0.08, value: 130 }, { id: 'own-pe', multiple: 24, now: 20 }, { id: 'reverse-dcf', implied: 0.02, past: 0.08, years: 5 }],
  assumptions: {
    category: 'steady', riskFree: 0.05, beta: 0.8, costOfEquity: 0.09, terminalGrowth: 0.03, growthStart: 0.08, growth3: 0.08, growth5: 0.08,
    netMargin: 0.2, normalEps: 5, shares: 1e9, cash: 1e9, debt: 1e9, revenue: 2e10, wacc: 0.085, cashMargin: 0.18, fullGrowthYears: 5,
  },
};
let container: HTMLDivElement;
let root: Root;
const respond = (data: ValuationView) => vi.fn(async () => new Response(JSON.stringify({ data }), { status: 200 }));
async function render(fetcher: ReturnType<typeof vi.fn>, props: { isFund?: boolean; price?: number | null; baht?: number } = {}) {
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(
    <PriceDisplayProvider value={createPriceDisplay('USD', props.baht ? 'THB' : 'USD', props.baht ?? null)}>
      <FairValueSection symbol="KO" isFund={props.isFund ?? false} price={props.price === undefined ? 100 : props.price} />
    </PriceDisplayProvider>,
  ));
}
const button = (label: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(label));

beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the card', () => {
  it('shows one number, how far it is from the price, and at most three reasons', async () => {
    await render(respond({ result, computedAt: null }));
    expect(container.querySelector('h2')?.textContent).toBe('มูลค่าเหมาะสม');
    expect(container.querySelector('[data-testid="fair-value-amount"]')?.textContent).toBe('120.00 USD');
    expect(container.textContent).toContain('สูงกว่าราคาตอนนี้ 20%');
    expect(container.querySelectorAll('li')).toHaveLength(3);
    expect(container.textContent).toContain('ประเมินโดย PortKheaw จากงบล่าสุด · ไม่ใช่คำแนะนำซื้อขาย');
    expect(container.textContent).toContain('ใช้ดูว่าราคาตอนนี้คาดหวังกับธุรกิจไว้แค่ไหน ใช้เพื่อประกอบการตัดสินใจเท่านั้น');
    expect(container.textContent).not.toMatch(/ความมั่นใจ|คะแนน|ช่วงราคา|SEC|Alpaca|FRED/);
  });
  it('follows the page into baht, reasons included, and keeps the same percentage', async () => {
    await render(respond({ result, computedAt: null }), { baht: 30 });
    expect(container.querySelector('[data-testid="fair-value-amount"]')?.textContent).toBe('3,600.00 THB');
    expect(container.textContent).toContain('3,900.00 THB ต่อหุ้น');
    expect(container.textContent).toContain('สูงกว่าราคาตอนนี้ 20%');
  });
  it('shows methods, weights, assumptions and statement dates on tap', async () => {
    await render(respond({ result, computedAt: null }));
    await act(async () => button('ดูรายละเอียดการคำนวณ')!.click());
    const dialog = document.querySelector('[role="dialog"]')!.textContent!;
    for (const part of ['น้ำหนัก 40%', 'น้ำหนัก 20%', 'อัตราคิดลด (WACC)', '8.5%', 'บริษัทยื่นงบเมื่อ', 'งบถึงวันที่']) expect(dialog).toContain(part);
  });
  it('says nothing about the gap when the page has no price', async () => {
    await render(respond({ result, computedAt: null }), { price: null });
    expect(container.textContent).not.toContain('ราคาตอนนี้ 2');
  });
});

describe('a rough number', () => {
  const wide = { ...result, value: 115, rough: ['wide' as const], methods: [result.methods[0]!, result.methods[1]!, { ...result.methods[2]!, value: 50 }] };
  it('says so, gives the range, and does not colour the gap', async () => {
    await render(respond({ result: wide, computedAt: null }));
    expect(container.querySelector('[data-testid="fair-value-amount"]')?.textContent).toBe('115.00 USD');
    expect(container.querySelector('[data-testid="fair-value-rough"]')?.textContent).toBe('ประเมินคร่าวๆแต่ละวิธีให้ผลต่างกันมาก ตั้งแต่ 50.00 USD ถึง 130.00 USD');
    expect(container.innerHTML).not.toContain('--a-up');
    await act(async () => button('ดูรายละเอียดการคำนวณ')!.click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('จึงไม่ได้ใช้ค่าเฉลี่ยของทุกวิธี');
  });
  it('leaves out the filing day of a company without one', async () => {
    await render(respond({ result: { ...wide, rough: ['foreign'], statement: { periodEnd: '2026-09-30', filedAt: null, form: null } }, computedAt: null }));
    expect(container.textContent).toContain('เป็นบริษัทต่างประเทศ');
    await act(async () => button('ดูรายละเอียดการคำนวณ')!.click());
    expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain('บริษัทยื่นงบเมื่อ');
  });
  it('reads a result stored before rough figures existed', async () => {
    await render(respond({ result, computedAt: null }));
    expect(container.querySelector('[data-testid="fair-value-rough"]')).toBeNull();
  });
});

describe('without a number', () => {
  it('says why, and offers no working or disclaimer', async () => {
    await render(respond({ result: { status: 'unavailable', reason: 'losses', category: 'steady', modelVersion: 'test', date: '2026-12-24', price: 100, statement, methods: result.methods }, computedAt: null }));
    expect(container.textContent).toContain('ยังประเมินหุ้นนี้ไม่ได้');
    expect(container.textContent).toContain('ยังขาดทุน');
    expect(container.textContent).not.toMatch(/USD|ดูรายละเอียด/);
  });
  it('says a stock is waiting for its first run', async () => {
    await render(respond({ result: null, reason: 'pending' }));
    expect(container.textContent).toContain('กำลังรอคำนวณ');
  });
  it('says about when it will be ready, then shows the value by itself', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T10:01:00Z') });
    try {
      await render(respond({ result: null, reason: 'pending', wait: { step: 'first', readyAt: '2026-12-26T10:09:00.000Z' } }));
      expect(container.textContent).toContain('กำลังคำนวณหุ้นนี้ครั้งแรก น่าจะเสร็จราว 17:09 น.');
      const later = respond({ result, computedAt: null });
      vi.stubGlobal('fetch', later);
      await act(async () => { await vi.advanceTimersByTimeAsync(7 * 60_000); });
      expect(later).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(later).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('120.00 USD');
    } finally { vi.useRealTimers(); }
  });
  it.each([
    ['retry', 'อ่านงบของบริษัทนี้ยังไม่สำเร็จ'], ['late', 'ใช้เวลานานกว่าปกติ'], ['again', 'กำลังคำนวณใหม่'],
  ] as const)('tells a %s wait apart', async (step, words) => {
    await render(respond({ result: null, reason: 'pending', wait: { step, readyAt: '2026-12-26T10:09:00.000Z' } }));
    expect(container.textContent).toContain(words);
  });
  it('never asks the server about a fund', async () => {
    const fetcher = vi.fn();
    await render(fetcher, { isFund: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(container.textContent).toContain('เป็นกองทุน');
  });
  it('shows a placeholder while loading, then a retry after a failure that works', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await render(vi.fn(() => new Promise<Response>(() => undefined)));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(vi.fn(async () => new Response('{}', { status: 503 })));
    expect(container.textContent).toContain('โหลดข้อมูลไม่สำเร็จ');
    vi.stubGlobal('fetch', respond({ result, computedAt: null }));
    await act(async () => button('ลองอีกครั้ง')!.click());
    expect(container.textContent).toContain('120.00 USD');
  });
});

describe('the kind of business', () => {
  const chip = { ...result, assumptions: { ...result.assumptions, profile: 'chip' as const } };
  const shown = () => container.querySelector('[data-testid="fair-value-profile"]')?.textContent ?? null;
  it('is named with why it is valued that way', async () => {
    await render(respond({ result: chip, computedAt: null }));
    expect(shown()).toContain('ชิป');
    expect(shown()).toContain('จึงดูยอดขายคู่กับกำไร');
  });
  it('is not given as the reason when other methods were used', async () => {
    await render(respond({ result: { ...chip, rough: ['all-methods'] }, computedAt: null }));
    expect(shown()).toBeNull();
    expect(container.textContent).toContain('จึงให้ทุกวิธีช่วยกันประเมิน');
  });
});

describe('the range', () => {
  const ranged = { ...result, value: 100, band: { low: 80.4, high: 124.6 }, nextYearEps: 5 };
  const amount = () => container.querySelector('[data-testid="fair-value-amount"]')?.textContent;
  it('leads the card, with the middle, where the price stands and how it held up', async () => {
    await render(respond({ result: ranged, computedAt: null }));
    expect(amount()).toBe('80.4 – 125 USD');
    for (const part of ['ค่ากลาง 100 USD', 'ราคาตอนนี้อยู่ในช่วงนี้', 'ราวครึ่งหนึ่งของเวลา', 'ราคานี้คาดให้ธุรกิจโตช้ากว่าที่ผ่านมา']) expect(container.textContent).toContain(part);
  });
  it('follows the page into baht', async () => {
    await render(respond({ result: ranged, computedAt: null }), { baht: 30 });
    expect(amount()).toBe('2,410 – 3,740 THB');
  });
  it('keeps what the price expects and what analysts expect apart from the reasons', async () => {
    await render(respond({ result: ranged, computedAt: null }));
    const ahead = container.querySelector('[data-testid="fair-value-ahead"]')!;
    expect(ahead.querySelectorAll('li')).toHaveLength(2);
    expect(ahead.textContent).toContain('ราคานี้คาดว่ารายได้จะโตปีละ 2%');
    expect(ahead.textContent).toContain('20.0 เท่าของกำไรนั้น');
  });
});

describe('the past', () => {
  const quarter = (index: number) => `202${1 + Math.floor(index / 4)}-${['03-31', '06-30', '09-30', '12-31'][index % 4]}`;
  const history = { below: 1, inside: 11, above: 30, points: Array.from({ length: 12 }, (_, index) => ({ date: quarter(index), price: 50 + index, ...(index === 5 ? {} : { low: 40, high: 70 }) })) };
  const past = () => container.querySelector('[data-testid="fair-value-past"]');
  it('says how often the range held for this stock, and reads out a day by keyboard', async () => {
    await render(respond({ result, computedAt: null, history }));
    expect(past()!.textContent).toContain('ย้อนดู 42 ครั้ง ราคาในอีก 1 ปีอยู่ในช่วง 11 ครั้ง สูงกว่าช่วง 30 ครั้ง ต่ำกว่าช่วง 1 ครั้ง');
    expect(past()!.querySelectorAll('tr')).toHaveLength(13);
    const chart = past()!.querySelector('[role="group"]')!;
    await act(async () => chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(past()!.querySelector('[aria-live]')!.textContent).toContain('61.00 USD');
  });
  it('is left out when there is too little of it', async () => {
    await render(respond({ result, computedAt: null, history: { ...history, points: history.points.slice(0, 2) } }));
    expect(past()).toBeNull();
    await render(respond({ result, computedAt: null }));
    expect(past()).toBeNull();
  });
});

describe('trying other assumptions', () => {
  it('changes its own number and leaves the card alone', async () => {
    await render(respond({ result: { ...result, nextYearEps: 8 }, computedAt: null }));
    await act(async () => button('ลองปรับสมมติฐานเอง')!.click());
    const shown = () => document.querySelector('[data-testid="scenario-value"]')!.textContent;
    const before = shown();
    await act(async () => button('จากกำไร')!.click());
    expect(shown()).toBe('115.00 USD');
    await act(async () => button('ใช้กำไรที่นักวิเคราะห์คาด')!.click());
    expect(shown()).toBe('184.00 USD');
    await act(async () => button('ค่าของเรา')!.click());
    expect(shown()).toBe('115.00 USD');
    expect(before).not.toBe('115.00 USD');
    expect(container.querySelector('[data-testid="fair-value-amount"]')?.textContent).toBe('120.00 USD');
  });
});

describe('the business beside its group', () => {
  const quality = { kind: 'chip' as const, companies: 23, gap: 0.4, items: [{ id: 'roic' as const, value: 0.31, middle: 0.12, place: 'high' as const }] };
  it('shows quality apart from the range, and never colours a gap as good or bad', async () => {
    await render(respond({ result: { ...result, band: { low: 110, high: 140 }, quality }, computedAt: null }));
    expect(container.querySelector('[data-testid="fair-value-quality"]')?.textContent).toContain('สูงกว่ากลุ่ม · กลุ่มอยู่ที่ 12%');
    expect(container.querySelector('[data-testid="fair-value-group"]')?.textContent).toBe('หุ้นกลุ่มชิปโดยรวม ราคาสูงกว่าที่ประเมินราว 40%');
    expect(container.textContent).toContain('ราคาตอนนี้ต่ำกว่าช่วงนี้');
    expect(container.innerHTML).not.toMatch(/--a-up|--a-down/);
  });
});
