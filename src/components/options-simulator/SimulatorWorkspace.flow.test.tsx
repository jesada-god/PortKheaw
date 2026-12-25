// @vitest-environment jsdom

/**
 * The path a reader takes through the simulator: choose a contract by tapping,
 * read the answer, change a number, start again. The calculation is the real one
 * the server runs, so a result on screen here is a result the contract accepts.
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
import { computeWhatIf } from '@/src/lib/options-simulator/server-compute';
import SimulatorWorkspace from './SimulatorWorkspace';
import { visiblePayoff } from './SimulatorResults';

const NOW = new Date('2026-08-05T15:00:00Z');
const EXPIRATION = '2026-09-18';
const SPOT = 100;

function contract(strike: number, iv: number | null) {
  return {
    contractSymbol: `AAPL260918C${String(strike * 1000).padStart(8, '0')}`, underlyingSymbol: 'AAPL', type: 'call', expiration: EXPIRATION, strike,
    bid: 4.9, ask: 5, last: 5, mark: 4.95, volume: 10, openInterest: 20, inTheMoney: strike < SPOT, multiplier: 100, currency: 'USD',
    provider: 'x', marketDataProvider: 'x', marketDataFeed: 'indicative', asOf: NOW.toISOString(), oiAsOf: '2026-08-03',
    timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15,
    ...(iv === null ? {} : { impliedVolatility: iv, delta: 0.5, gamma: 0.01, theta: -0.1, vega: 0.2, rho: 0.1, valuationSource: 'provider' }),
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let computes: Array<{ url: string; input: Parameters<typeof computeWhatIf>[0] }>;
let saved: unknown[];
let held: unknown[];
let compared: number;
let refuse: number;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

function serve(iv: number | null = 0.4) {
  vi.stubGlobal('fetch', vi.fn((request: RequestInfo | URL, init?: RequestInit) => {
    const url = String(request);
    if (url.includes('/api/market/search')) return json({ data: [{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', assetType: 'Stock', status: 'active', currency: 'USD' }] });
    if (url.includes('/api/market/quote/')) return json({ data: { price: SPOT }, meta: { provider: null, timestamp: NOW.toISOString(), freshness: { status: 'realtime', asOf: NOW.toISOString() } } });
    const envelope = { underlyingSymbol: 'AAPL', provider: 'x', asOf: NOW.toISOString(), timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [], expirations: [EXPIRATION] };
    if (url.includes('/options/expirations')) return json({ data: envelope });
    if (url.includes('/options/chain')) return json({ data: { ...envelope, spot: SPOT, expiration: EXPIRATION, completeness: 1, calls: [90, 95, 100, 105, 110].map((strike) => contract(strike, iv)), puts: [] } });
    if (url.includes('/compute/compare')) {
      compared += 1;
      const { inputs } = JSON.parse(String(init?.body)) as { inputs: Array<Parameters<typeof computeWhatIf>[0]> };
      return json({ data: { valuations: inputs.map((input) => computeWhatIf(input).valuation) }, error: null });
    }
    if (url.includes('/api/option-simulations/positions')) return json({ data: { items: held } });
    if (url.includes('/compute/what-if')) {
      if (refuse > 0) { refuse -= 1; return json({ data: null, error: { code: 'rate-limited', message: 'คุณส่งคำขอถี่เกินไป', retryable: true, retryAfterSeconds: 3 } }, 429); }
      const { input } = JSON.parse(String(init?.body)) as { input: Parameters<typeof computeWhatIf>[0] };
      computes.push({ url, input });
      return json({ data: computeWhatIf(input), error: null });
    }
    if (url.includes('/api/option-simulations')) return json({ data: { items: saved } });
    return json({}, 401);
  }));
}

const one = <T extends HTMLElement = HTMLElement>(testId: string) => container.querySelector<T>(`[data-testid="${testId}"]`);
const button = (text: string | RegExp) => {
  const found = [...container.querySelectorAll('button')].find((item) => typeof text === 'string' ? item.textContent?.trim() === text : text.test(item.textContent ?? ''));
  if (!found) throw new Error(`No button ${text}`);
  return found;
};
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async (target: HTMLElement, ms = 50) => { await act(async () => { target.click(); }); await wait(ms); };
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function open(tier: 'pro' | 'elite' = 'elite') {
  await act(async () => { root.render(<EntitlementProvider tier={tier} authenticated trialOffer="used"><SimulatorWorkspace initialType="what-if" /></EntitlementProvider>); });
  await wait(50);
}
async function chooseContract() {
  await type(container.querySelector<HTMLInputElement>('[data-validation-path="symbol"]')!, 'AAPL');
  await wait(400);
  await press(button(/Apple Inc\./));
  await press(button(/^\$105/));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.stubGlobal('confirm', vi.fn(() => true));
  localStorage.clear();
  computes = []; saved = []; held = []; compared = 0; refuse = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('choosing a contract and reading the answer', () => {
  it('goes from a stock name to a result without a form or a calculate button', async () => {
    serve();
    await open();
    await chooseContract();
    await wait(1_000);
    expect(one('contract-summary')?.textContent).toContain('ซื้อ Call $105');
    expect(computes).toHaveLength(1);
    // The reader pays the ask, not the mid or the last trade.
    expect(computes[0].input.legs[0].entryPremium).toBe(5);
    expect(one('what-if-results')?.textContent).toContain('ถ้า AAPL อยู่ที่');
  });

  it('sends one request for a drag, not one per step', async () => {
    serve();
    await open();
    await chooseContract();
    await wait(1_000);
    const slider = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    for (const step of ['1', '4', '8', '12']) { await type(slider, step); await wait(40); }
    await wait(1_000);
    expect(computes).toHaveLength(2);
    expect(computes[1].input.scenario.targetPrice).toBeGreaterThan(SPOT);
  });

  it('clears the old result when the reader starts again', async () => {
    serve();
    await open();
    await chooseContract();
    await wait(1_000);
    expect(one('what-if-results')).not.toBeNull();
    await press(button('ที่บันทึกไว้'));
    const startNew = [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'เริ่มใหม่')!;
    await press(startNew, 1_000);
    expect(one('what-if-results')).toBeNull();
    expect(one('contract-summary')).toBeNull();
    expect(one('contract-picker')).not.toBeNull();
  });

  it('asks for the one number the plan does not include instead of inventing it', async () => {
    serve(null);
    await open('pro');
    await chooseContract();
    await wait(1_000);
    expect(one('provider-contract-gaps')?.textContent).toContain('IV');
    expect(computes).toHaveLength(0);
    await type(container.querySelector<HTMLInputElement>('[data-validation-path="legs.0.impliedVolatility"]')!, '40');
    await press(button('ดูผล'), 1_000);
    expect(computes[0].input.legs[0].impliedVolatility).toBeCloseTo(0.4);
    expect(one('what-if-results')).not.toBeNull();
  });
});

describe('contracts the reader already holds', () => {
  const HELD = { id: 'p:1', portfolioName: 'หลัก', symbol: 'AAPL', optionKind: 'call', side: 'long', strike: 105, expiration: EXPIRATION, contracts: 3, multiplier: 100, premium: 2.5 };

  it('simulates at the price they paid, not at the price quoted now', async () => {
    held = [HELD];
    serve();
    await open();
    await press(button(/^AAPL Call \$105/), 1_000);
    expect(one('contract-summary')?.textContent).toContain('ซื้อ Call $105');
    expect(computes[0].input.legs[0]).toMatchObject({ entryPremium: 2.5, quantity: 3, side: 'buy', impliedVolatility: 0.4 });
    expect(computes[0].input.spot).toBe(SPOT);
  });

  it('says that its own column uses the price paid when other strikes are compared', async () => {
    held = [HELD];
    serve();
    await open();
    await press(button(/^AAPL Call \$105/), 1_000);
    await press(button('เทียบกับราคาใช้สิทธิอื่น'), 1_500);
    expect(one('compare-contracts')?.textContent).toContain('คิดจากต้นทุนของคุณ');
  });

  it('keeps a sold contract sold', async () => {
    held = [{ ...HELD, side: 'short' }];
    serve();
    await open();
    await press(button(/^AAPL Call \$105/), 1_000);
    expect(computes[0].input.legs[0].side).toBe('sell');
  });

  it('shows nothing when nothing is held', async () => {
    serve();
    await open();
    expect(one('held-options')).toBeNull();
  });
});

describe('comparing strikes', () => {
  it('answers for every column in one request and matches the single calculation', async () => {
    serve();
    await open();
    await chooseContract();
    await wait(1_000);
    await press(button('เทียบกับราคาใช้สิทธิอื่น'), 1_500);
    expect(compared).toBe(1);
    expect([...one('compare-table')!.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['$100', '$105ที่เลือกไว้', '$110']);
    const shown = one('compare-table')!.querySelector('tbody tr td')!.textContent;
    await press([...container.querySelectorAll('button')].find((item) => item.getAttribute('aria-label')?.endsWith('$100'))!, 1_500);
    expect(one('contract-summary')?.textContent).toContain('ซื้อ Call $100');
    // The number promised in the table is the number the reader gets.
    const single = Number(one('what-if-results')?.dataset.projectedPnl);
    expect(shown).toContain(Math.abs(single).toLocaleString('en-US', { maximumFractionDigits: Math.abs(single) >= 100 ? 0 : 2 }));
  });

  it('says so when it borrows the volatility the reader typed', async () => {
    serve(null);
    await open('pro');
    await chooseContract();
    await type(container.querySelector<HTMLInputElement>('[data-validation-path="legs.0.impliedVolatility"]')!, '40');
    await press(button('ดูผล'), 1_000);
    await press(button('เทียบกับราคาใช้สิทธิอื่น'), 1_500);
    expect(one('compare-contracts')?.textContent).toContain('ใช้ IV ที่คุณกรอกไว้กับทุกสัญญา');
  });
});

describe('when calculations arrive too fast', () => {
  it('waits and asks again without showing the reader an error', async () => {
    serve();
    refuse = 1;
    await open();
    await chooseContract();
    await wait(1_000);
    expect(one('what-if-results')).toBeNull();
    expect(container.textContent).not.toContain('ถี่เกินไป');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await wait(3_000);
    expect(one('what-if-results')).not.toBeNull();
  });

  it('does not ask twice for a number it already has', async () => {
    serve();
    await open();
    await chooseContract();
    await wait(1_000);
    const slider = container.querySelector<HTMLInputElement>('input[type="range"]')!;
    await type(slider, '8'); await wait(1_000);
    await type(slider, '0'); await wait(1_000);
    expect(computes).toHaveLength(2);
    expect(one('what-if-results')?.getAttribute('aria-busy')).toBe('false');
  });
});

describe('visiblePayoff', () => {
  const points = Array.from({ length: 31 }, (_, index) => ({ price: index * 10, profitLoss: Math.max(0, index * 10 - 100) - 5 }));

  it('zooms to the prices that matter and keeps every value on the original line', () => {
    const shown = visiblePayoff(points, [100, 105, null]);
    expect(shown[0].price).toBeCloseTo(80);
    expect(shown.at(-1)?.price).toBeCloseTo(126);
    expect(shown.at(-1)?.profitLoss).toBeCloseTo(21);
    for (const point of shown) expect(point.profitLoss).toBeCloseTo(Math.max(0, point.price - 100) - 5);
  });

  it('returns the full line when there is nothing to centre on', () => {
    expect(visiblePayoff(points, [null, 0])).toBe(points);
  });
});

describe('ResumeSimulation', () => {
  it('links back to a saved simulation and stays out of the way when there is none', async () => {
    serve();
    const show = (key: number) => act(async () => { root.render(<EntitlementProvider key={key} tier="pro" authenticated trialOffer="used"><ResumeSimulation /></EntitlementProvider>); });
    await show(1); await wait(50);
    expect(one('resume-simulation')).toBeNull();
    saved = [{ id: 'abc', name: 'AAPL Call', symbol: 'AAPL', simulationType: 'monte-carlo' }];
    await show(2); await wait(50);
    // Monte Carlo is not in the Pro plan, so the link opens the view this reader has.
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/tools/what-if?saved=abc');
  });
});
