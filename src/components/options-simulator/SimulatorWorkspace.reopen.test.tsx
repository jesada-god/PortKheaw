// @vitest-environment jsdom

/**
 * Opening a simulation again after time has passed. Seen in the wild: an RKLB
 * Call saved in July at $67.62 opened in December still saying "อีก 40 วัน"
 * and calling July's price the price now, months after the contract had ended.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/tools/what-if',
}));
vi.mock('@/src/components/layout/Header', () => ({ default: ({ title }: { title: string }) => <header>{title}</header> }));
vi.mock('@/src/lib/market-data/fx/client', () => ({ fetchFxRate: () => Promise.resolve({ quote: null }) }));

import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { ResumeSimulation } from '@/src/components/tools/ResumeSimulation';
import { DRAFT_STORAGE_KEY } from '@/src/lib/options-simulator/draft';
import { computeWhatIf } from '@/src/lib/options-simulator/server-compute';
import type { SimulationWorkspace } from '@/src/lib/options-simulator/types';
import SimulatorWorkspace, { seedWorkspace, withCalendarDates } from './SimulatorWorkspace';

const SAVED_ON = '2026-07-19';
const EXPIRATION = '2026-08-28';

function simulation(patch: Partial<SimulationWorkspace> = {}): SimulationWorkspace & { id: string; updatedAt: string } {
  const base = withCalendarDates(seedWorkspace('what-if'), SAVED_ON);
  return {
    ...base, id: 'rklb', name: 'RKLB Call', symbol: 'RKLB', companyName: 'Rocket Lab', underlyingPrice: 67.62, dataStatus: 'delayed',
    dataTimestamp: '2026-07-17T20:00:00.000Z', updatedAt: '2026-07-19T10:00:00.000Z',
    legs: [{ ...base.legs[0], strike: 65, expiration: EXPIRATION, impliedVolatility: 0.9, entryPremium: 8 }],
    scenarios: [{ ...base.scenarios[0], targetPrice: 67.62, valuationDate: '2026-08-10' }],
    ...patch,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let saved: unknown[];
let computes: Array<Parameters<typeof computeWhatIf>[0]>;
let quotes: number;
let price: (() => Promise<Response>);
let writes: string[];
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const latest = (value: number) => () => json({ data: { price: value }, meta: { provider: null, timestamp: new Date().toISOString(), freshness: { status: 'realtime', asOf: new Date().toISOString() } } });

const one = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const text = (testId: string) => one(testId)?.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async (label: string) => { await act(async () => { button(label)!.click(); }); await wait(50); };
/** Updates render when an `act` ends, so each step the page takes needs its own. */
const settle = async () => { for (const ms of [50, 50, 50, 50, 1_000, 50]) await wait(ms); };
async function open(at: string, search = '?saved=rklb') {
  vi.setSystemTime(new Date(at));
  window.history.replaceState({}, '', `/tools/what-if${search}`);
  await act(async () => { root.render(<EntitlementProvider tier="elite" authenticated trialOffer="used"><SimulatorWorkspace initialType="what-if" /></EntitlementProvider>); });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.stubGlobal('confirm', vi.fn(() => true));
  localStorage.clear();
  saved = [simulation()]; computes = []; quotes = 0; writes = []; price = latest(56.44);
  vi.stubGlobal('fetch', vi.fn((request: RequestInfo | URL, init?: RequestInit) => {
    const url = String(request);
    if (init?.method === 'PUT' || init?.method === 'DELETE') writes.push(url);
    if (url.includes('/api/market/quote/')) {
      quotes += 1;
      return Promise.race([price(), new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))]);
    }
    if (url.includes('/compute/what-if')) {
      const { input } = JSON.parse(String(init?.body)) as { input: Parameters<typeof computeWhatIf>[0] };
      computes.push(input);
      return json({ data: computeWhatIf(input), error: null });
    }
    if (url.includes('/positions')) return json({ data: { items: [] } });
    // Never quicker than the page itself, as no network is.
    if (url.includes('/api/option-simulations')) return new Promise((resolve) => setTimeout(() => resolve(json({ data: { items: saved } })), 20));
    return json({}, 401);
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); localStorage.clear();
  window.history.replaceState({}, '', '/tools/what-if');
});

describe('a contract that has ended', () => {
  it('says so, offers a new contract and calculates nothing', async () => {
    await open('2026-12-26T16:00:00Z');
    expect(text('contract-ended')).toContain('สัญญานี้หมดอายุแล้ว');
    expect(text('contract-summary')).toContain('หมดอายุแล้วเมื่อ 28 ส.ค. 2569');
    expect(container.textContent).not.toMatch(/อีก \d+ วัน/);
    expect(container.textContent).not.toContain('ราคาตอนนี้');
    expect(one('what-if-controls')).toBeNull();
    expect(button('บันทึกแล้ว')).toBeUndefined();
    expect(computes).toHaveLength(0);
    expect(writes).toEqual([]);
    await press('เลือกสัญญาใหม่');
    expect(one('contract-picker')).not.toBeNull();
  });

  it('is kept as a draft too, not dropped without a word', async () => {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(simulation({ id: undefined })));
    await open('2026-12-26T16:00:00Z', '');
    expect(text('contract-ended')).toContain('สัญญานี้หมดอายุแล้ว');
  });

  it('ends at the New York close, not at midnight in Bangkok', async () => {
    // 02:00 on the 29th in Bangkok, still trading on the 28th in New York.
    await open('2026-08-28T19:00:00Z');
    expect(text('contract-ended')).toContain('สัญญานี้หมดอายุวันนี้');
    vi.setSystemTime(new Date('2026-08-28T20:01:00Z'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(text('contract-ended')).toContain('สัญญานี้หมดอายุแล้ว');
  });

  it('lets the rest of a position go on once the ended contract is removed', async () => {
    const base = simulation();
    saved = [simulation({ legs: [base.legs[0], { ...base.legs[0], id: 'leg-2', strike: 70, expiration: '2027-01-15' }] })];
    await open('2026-12-26T16:00:00Z');
    expect(text('contract-ended')).toContain('มีสัญญาที่ครบอายุแล้ว');
    await press('แก้ตัวเลข');
    await act(async () => { container.querySelector<HTMLElement>('[aria-label="ลบสัญญาที่ 1"]')!.click(); });
    await press('ดูผล');
    await settle();
    expect(one('contract-ended')).toBeNull();
    expect(text('contract-summary')).toContain('อีก 20 วัน');
    expect(computes.at(-1)).toMatchObject({ spot: 56.44, valuationDate: '2026-12-26' });
  });

  it('is marked in the list before it is opened', async () => {
    vi.setSystemTime(new Date('2026-12-26T16:00:00Z'));
    await act(async () => { root.render(<EntitlementProvider tier="elite" authenticated trialOffer="used"><ResumeSimulation /></EntitlementProvider>); });
    await wait(50);
    expect(text('resume-simulation')).toContain('หมดอายุแล้ว');
  });
});

describe('a contract still open', () => {
  it('counts from today and uses the latest price, with the saved one beside it', async () => {
    await open('2026-08-03T16:00:00Z');
    expect(text('contract-summary')).toContain('อีก 25 วัน');
    expect(text('contract-summary')).toContain('$56.44');
    expect(text('saved-price-note')).toContain('ราคาตอนบันทึก $67.62');
    expect(text('saved-price-note')).toContain('17 ก.ค. 2569');
    expect(computes).toHaveLength(1);
    expect(computes[0]).toMatchObject({ spot: 56.44, valuationDate: '2026-08-03', scenario: { targetPrice: 56.44, targetDate: '2026-08-10' } });
    // What was paid and the saved volatility are the reader's own, and labelled as such.
    expect(computes[0].legs[0]).toMatchObject({ entryPremium: 8, impliedVolatility: 0.9 });
    expect(text('what-if-controls')).toContain('ตอนบันทึก 90.0%');
    expect(button('บันทึกแล้ว')).toBeDefined();
    expect(writes).toEqual([]);
  });

  it('calculates nothing from the old price while the new one is on its way', async () => {
    price = () => new Promise(() => undefined);
    await open('2026-08-03T16:00:00Z');
    expect(text('saved-price-note')).toContain('กำลังดึงราคาล่าสุด');
    expect(computes).toHaveLength(0);
    await wait(9_000);
    await settle();
    expect(text('saved-price-note')).toContain('ดึงราคาล่าสุดไม่ได้');
    expect(computes[0]).toMatchObject({ spot: 67.62, valuationDate: '2026-08-03' });
  });

  it('never calls the saved price the price now when the latest cannot be had', async () => {
    price = () => json({ data: null }, 503);
    await open('2026-08-03T16:00:00Z');
    expect(container.textContent).not.toContain('ราคาตอนนี้');
    expect(text('what-if-controls')).toContain('ราคาตอนบันทึก');
    price = latest(56.44);
    await press('ลองใหม่');
    await settle();
    expect(container.textContent).toContain('ราคาตอนนี้');
    expect(computes.at(-1)?.spot).toBe(56.44);
  });

  it('starts again from the new day when the page was left open overnight', async () => {
    await open('2026-08-03T16:00:00Z');
    vi.setSystemTime(new Date('2026-08-05T16:00:00Z'));
    price = latest(60);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(text('contract-summary')).toContain('อีก 23 วัน');
    expect(quotes).toBe(2);
    expect(computes.at(-1)).toMatchObject({ spot: 60, valuationDate: '2026-08-05' });
  });

  it('does not rewrite a draft that was only looked at', async () => {
    const draft = JSON.stringify(simulation({ id: undefined }));
    localStorage.setItem(DRAFT_STORAGE_KEY, draft);
    await open('2026-08-03T16:00:00Z', '');
    await wait(3_000);
    expect(text('contract-summary')).toContain('$56.44');
    expect(localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(draft);
  });
});
