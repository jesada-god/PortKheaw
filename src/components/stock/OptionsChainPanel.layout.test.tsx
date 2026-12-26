// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionContract, OptionsChain } from '@/src/lib/market-data/options/contracts';
import { calculateExpectedMove } from '@/src/lib/market-data/options/analytics';
import type { MarketDataLabel } from '@/src/lib/stock-detail/market-source';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const loadExpirations = vi.fn();
const loadChain = vi.fn();
const resetChain = vi.fn();
const retryExpirations = vi.fn();
vi.mock('@/src/lib/stock-detail/options-source', () => ({
  DEFAULT_EXPIRATIONS_COOLDOWN_MS: 60_000,
  OPTIONS_CHAIN_RATE_LIMIT_COOLDOWN_MS: 60_000,
  optionsExpirationsCoordinator: { load: (symbol: string) => loadExpirations(symbol), retry: (symbol: string) => retryExpirations(symbol) },
  optionsChainCoordinator: {
    load: (symbol: string, expiration: string, price: number | null, options: { wallsEntitled?: boolean }) => loadChain(symbol, expiration, price, options),
    reset: (symbol: string, expiration: string, wallsEntitled?: boolean) => resetChain(symbol, expiration, wallsEntitled),
  },
}));

import { OptionsChainPanel } from './OptionsChainPanel';

vi.stubGlobal('React', React);
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-07-27T13:30:00.000Z';
const EXPIRATION = '2026-08-21';
const SPOT = 208.5;
/** A real OCC-format symbol: 20 characters, the longest thing a row must hold. */
const LONG_SYMBOL = 'RKLB260821C00012500X';

function contract(overrides: Partial<OptionContract> & Pick<OptionContract, 'type' | 'strike'>): OptionContract {
  return {
    contractSymbol: `AAPL260821${overrides.type === 'call' ? 'C' : 'P'}00${overrides.strike}000`,
    underlyingSymbol: 'AAPL', expiration: EXPIRATION,
    bid: null, ask: null, last: null, mark: null,
    volume: null, openInterest: null, impliedVolatility: null,
    delta: null, gamma: null, theta: null, vega: null, rho: null,
    inTheMoney: null, multiplier: 100, currency: 'USD',
    provider: 'alpaca', marketDataProvider: null, marketDataFeed: null,
    asOf: AS_OF, oiAsOf: null, timestampKind: 'receipt', status: 'delayed',
    delayedMinutes: null, valuationSource: null,
    ...overrides,
  };
}

const chain: OptionsChain = {
  underlyingSymbol: 'AAPL', spot: SPOT, expiration: EXPIRATION, expirations: [EXPIRATION],
  calls: [
    contract({ type: 'call', strike: 200, bid: 9.4, ask: 9.8, last: 9.6, volume: 0, openInterest: 1250, impliedVolatility: 0.3125, delta: 0.71, gamma: 0.02, theta: -0.08, contractSymbol: LONG_SYMBOL }),
    contract({ type: 'call', strike: 210 }),
  ],
  puts: [
    contract({ type: 'put', strike: 200, bid: 1.1, ask: 1.3, openInterest: 640 }),
  ],
  provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed',
  delayedMinutes: 15, completeness: 0.92, warnings: [],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('React', React);
  // Every case here runs in a window without focus, as beside another app or the
  // console: the page used to ask for nothing there and say there was no data.
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  push.mockReset();
  onBack.mockReset();
  loadExpirations.mockReset().mockResolvedValue({ ok: true, data: { underlyingSymbol: 'AAPL', expirations: [EXPIRATION], provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] }, expirations: [EXPIRATION] });
  loadChain.mockReset().mockResolvedValue({ ok: true, chain });
  resetChain.mockReset().mockReturnValue(true);
  retryExpirations.mockReset();
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const UNDERLYING: MarketDataLabel = {
  mode: 'DELAYED', provider: 'alpaca', source: 'snapshot', exchangeTimestamp: AS_OF,
  receivedAt: AS_OF, delayAgeSeconds: 900, fallbackNote: null,
};

async function renderChain(tier: 'basic' | 'pro' | 'elite' = 'elite', props: Partial<React.ComponentProps<typeof OptionsChainPanel>> = {}) {
  await act(async () => {
    root.render(<EntitlementProvider tier={tier} authenticated trialOffer="used"><OptionsChainPanel symbol="AAPL" acceptedPrice={SPOT} underlyingLabel={UNDERLYING} now={AS_OF} onBack={onBack} {...props} /></EntitlementProvider>);
  });
  // The first date, then its chain, each load on its own.
  for (let index = 0; index < 4; index += 1) await act(async () => { await Promise.resolve(); });
}

const onBack = vi.fn();
const text = () => container.textContent ?? '';
function rows(): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-testid="options-strike-row"]')];
}
function click(element: Element) {
  act(() => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
function button(label: string, scope: Element = container): HTMLButtonElement {
  return [...scope.querySelectorAll('button')].find((node) => node.textContent?.includes(label))!;
}
const open = (index: number) => click(rows()[index].querySelector('button')!);
const storedLines = () => JSON.parse(window.localStorage.getItem('nexora:strike-lines:AAPL:v1') ?? '[]');

describe('OptionsChainPanel page', () => {
  it('opens the nearest date by itself, without the Elite-only Walls request', async () => {
    loadExpirations.mockResolvedValue({ ok: true, data: { underlyingSymbol: 'AAPL', expirations: ['2026-07-27', EXPIRATION, '2027-09-17'], provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] }, expirations: ['2026-07-27', EXPIRATION, '2027-09-17'] });
    await renderChain();
    // Today's own expiry has no time left in it, so it is offered and not chosen.
    expect(loadChain).toHaveBeenCalledTimes(1);
    expect(loadChain).toHaveBeenCalledWith('AAPL', EXPIRATION, SPOT, { wallsEntitled: false });
    const pills = [...container.querySelectorAll('[data-testid="options-expirations"] button')];
    expect(pills.map((pill) => pill.textContent)).toEqual(['27 ก.ค. · วันนี้', '21 ส.ค. · 25 วัน', '17 ก.ย. 2570 · 417 วัน']);
    expect(pills.map((pill) => pill.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
  });

  it('moves on from a date with no contracts, but never off one the reader picked', async () => {
    const dates = [EXPIRATION, '2026-08-28', '2026-09-04'];
    loadExpirations.mockResolvedValue({ ok: true, data: { underlyingSymbol: 'AAPL', expirations: dates, provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] }, expirations: dates });
    loadChain.mockImplementation(async (_symbol: string, expiration: string) => (
      expiration === '2026-08-28' ? { ok: true, chain: { ...chain, expiration } } : { ok: true, chain: { ...chain, expiration, calls: [], puts: [] } }
    ));
    await renderChain();
    expect(container.querySelector('[data-testid="options-expirations"] [aria-pressed="true"]')?.textContent).toContain('28 ส.ค.');
    await act(async () => { button('4 ก.ย.').click(); });
    expect(container.querySelector('[data-testid="options-expirations"] [aria-pressed="true"]')?.textContent).toContain('4 ก.ย.');
    expect(text()).toContain('ไม่มีสัญญาในวันหมดอายุนี้');
  });

  it('shows one side at a time: strike, distance and what one contract costs', async () => {
    await renderChain();
    expect(rows()).toHaveLength(2);
    // Mid 9.60 × 100.
    expect(rows()[0].textContent).toBe('$200ต่ำกว่า 4.1%$960');
    expect(rows()[1].textContent).toContain('สูงกว่า 0.7%');
    // No quote on this one: a dash, never a zero.
    expect(rows()[1].querySelector('button')?.textContent).toMatch(/–$/);
    click(button('Put · มองลง'));
    expect(rows()[0].textContent).toBe('$200ต่ำกว่า 4.1%$120');
  });

  it('renders a missing side as a dash instead of inventing a contract', async () => {
    await renderChain();
    click(button('Put · มองลง'));
    const empty = rows()[1].querySelector<HTMLElement>('[data-testid="option-cell-put-empty"]')!;
    expect(empty.textContent).toContain('–');
    expect(rows()[1].querySelector('button')).toBeNull();
  });

  it('rules the stock price between the strikes on either side of it', async () => {
    await renderChain();
    const order = [...container.querySelector('[data-testid="options-strike-list"]')!.children].map((node) => node.getAttribute('aria-label') ?? node.textContent);
    expect(order).toEqual(['Strike 200', 'ราคาหุ้น $208.50', 'Strike 210']);
  });

  it('opens one row at a time, with break-even, both prices and the spread', async () => {
    await renderChain();
    open(0);
    const call = rows()[0].querySelector<HTMLElement>('[data-testid="option-cell-call"]')!;
    expect(call.textContent).toContain('คุ้มทุนวันหมดอายุ$209.60');
    expect(call.textContent).toContain('$9.8 / $9.4');
    expect(call.querySelector('[data-testid="option-spread"]')?.textContent).toBe('4.2% ปกติ');
    open(1);
    expect(rows()[0].querySelector('[data-testid="option-cell-call"]')).toBeNull();
    expect(rows()[1].querySelector('[data-testid="option-spread"]')?.textContent).toBe('–');
    click(button('Put · มองลง'));
    open(0);
    // Strike 200 − Mid 1.20, and 0.20 ÷ 1.20.
    expect(rows()[0].textContent).toContain('คุ้มทุนวันหมดอายุ$198.80');
    expect(rows()[0].querySelector('[data-testid="option-spread"]')?.textContent).toBe('16.7% กว้าง');
  });

  it('keeps every deep value, dashes for what is absent and a real zero', async () => {
    await renderChain();
    open(0);
    const values = () => [...rows()[0].querySelectorAll('[data-testid="option-deep-values"] dd')].map((node) => node.textContent);
    expect(values()).toEqual(['9.6', '9.6', '0', '1,250', '31.25%', '8.5', '0.71', '0.02', '-0.08', 'ITM · ใช้สิทธิตอนนี้ได้กำไรส่วนต่าง', LONG_SYMBOL]);
    click(button('Put · มองลง'));
    open(0);
    expect(values().slice(0, 9)).toEqual(['1.2', '–', '–', '640', '–', '0', '–', '–', '–']);
  });

  it('states once, not per row, that there are no Greeks to show', async () => {
    loadChain.mockResolvedValue({
      ok: true,
      chain: { ...chain, calls: chain.calls.map((item) => ({ ...item, delta: null, gamma: null, theta: null, impliedVolatility: null })) },
    });
    await renderChain();
    expect(container.querySelectorAll('[data-testid="options-greeks-missing"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="options-expected-range"]')?.textContent).toBe('–');
  });

  it('offers the simulator first, then the portfolio and the chart line', async () => {
    await renderChain();
    open(0);
    const call = rows()[0].querySelector<HTMLElement>('[data-testid="option-cell-call"]')!;
    expect([...call.querySelectorAll('button')].map((node) => node.textContent)).toEqual(['ลองจำลองกำไร–ขาดทุน', 'เพิ่มเข้าพอร์ต', 'ตีเส้นในกราฟ']);
    expect(call.querySelector('[data-testid="option-add-to-portfolio-call"]')).not.toBeNull();
    click(button('Put · มองลง'));
    open(0);
    expect(container.querySelector('[data-testid="option-add-to-portfolio-put"]')).not.toBeNull();
  });

  it('keeps the strike line writing a real chart line, and says it did', async () => {
    await renderChain();
    open(0);
    click(button('ตีเส้นในกราฟ'));
    expect(storedLines()).toEqual([expect.objectContaining({ id: `option:${LONG_SYMBOL}`, price: 200, optionType: 'call', expiration: EXPIRATION, visible: true })]);
    expect(text()).toContain('ตีเส้นแล้ว');
    // Pressed again, it comes off the chart.
    click(button('ตีเส้นแล้ว'));
    expect(storedLines()).toEqual([]);
  });

  it('keeps Simulator navigating with the contract and underlying provenance', async () => {
    await renderChain();
    open(0);
    click(button('ลองจำลองกำไร–ขาดทุน'));
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0][0], 'https://example.test');
    expect(url.pathname).toBe('/tools/what-if');
    expect(url.searchParams.get('contract')).toBe(LONG_SYMBOL);
    expect(url.searchParams.get('symbol')).toBe('AAPL');
    expect(url.searchParams.get('underlyingPrice')).toBe(String(SPOT));
    expect(url.searchParams.get('underlyingMode')).toBe('DELAYED');
  });

  it('starts at the five nearest strikes and opens the old ranges on request', async () => {
    const strikes = [150, 180, 190, 200, 205, 210, 215, 220, 245];
    loadChain.mockResolvedValue({ ok: true, chain: { ...chain, calls: strikes.map((strike) => contract({ type: 'call', strike, bid: 1, ask: 1.1, impliedVolatility: 0.3125 })) } });
    await renderChain();
    const shown = () => rows().map((row) => row.getAttribute('aria-label'));
    expect(shown()).toEqual(['Strike 200', 'Strike 205', 'Strike 210', 'Strike 215', 'Strike 220']);
    click(button('ดู Strike เพิ่ม'));
    // ±20%, as the range always opened on.
    expect(shown()).toHaveLength(8);
    // Inside that range but outside the expected one (191–226): said, not hidden.
    expect(rows().filter((row) => row.textContent?.includes('นอกช่วงที่ตลาดคาด')).map((row) => row.getAttribute('aria-label')))
      .toEqual(['Strike 180', 'Strike 190', 'Strike 245']);
    click(button('±50%'));
    expect(shown()).toHaveLength(9);
    click(button('ดูเฉพาะใกล้ราคา'));
    expect(shown()).toHaveLength(5);
  });

  it('states the expected range from the existing calculation and draws it on the chart', async () => {
    await renderChain();
    const expected = calculateExpectedMove({ ...chain, spot: SPOT });
    expect(container.querySelector('[data-testid="options-expected-range"]')?.textContent)
      .toBe(`$${Math.round(expected.lower!)} – $${Math.round(expected.upper!)}`);
    expect(text()).toContain(`ขึ้นหรือลงราว ${(expected.movePercent! * 100).toFixed(1)}%`);
    click(button('ใส่กรอบในกราฟ'));
    expect(storedLines().map((line: { price: number }) => line.price)).toEqual([expected.lower, expected.upper]);
  });

  it('warns in Thai when most of the chain is missing, and not otherwise', async () => {
    await renderChain();
    expect(container.querySelector('[data-testid="options-low-completeness"]')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    loadChain.mockResolvedValue({ ok: true, chain: { ...chain, completeness: 0.15 } });
    await renderChain('elite', { marketClosed: true });
    expect(container.querySelector('[data-testid="options-low-completeness"]')?.textContent).toBe('ข้อมูลสัญญามาแค่ 15% ใช้ดูคร่าว ๆ เท่านั้น');
    expect(text()).toContain('ตลาดปิดอยู่');
  });

  it('puts Call and Put open interest on one scale, highest price first', async () => {
    await renderChain();
    const oi = container.querySelector('[data-testid="options-oi"]')!;
    const bars = [...oi.querySelectorAll('button')];
    expect(bars.map((bar) => bar.textContent)).toEqual(['$210–', '$2001.25K', '640']);
    expect(bars.map((bar) => (bar.children[1] as HTMLElement).style.width)).toEqual(['0%', '100%', '51.2%']);
    click(bars[1]);
    expect(oi.textContent).toContain('ห่างจากราคาหุ้น$8.50');
    click(button('เพิ่มลงกราฟ', oi));
    expect(storedLines()).toEqual([expect.objectContaining({ id: `oi:${LONG_SYMBOL}`, price: 200 })]);
  });

  it('prints Thai dates and one disclaimer, with no English status or ISO date', async () => {
    await renderChain();
    expect(text()).not.toMatch(/\d{4}-\d{2}-\d{2}|DELAYED|CACHED|STALE|alpaca/);
    expect(text().match(/คำแนะนำซื้อขาย/g)).toHaveLength(1);
    expect(container.querySelector('[data-testid="options-footer"]')?.textContent).toContain('ข้อมูลล่าช้า 15 นาที · รับเมื่อ');
  });

  it('says what went wrong and lets the reader try again', async () => {
    loadExpirations.mockResolvedValueOnce({ ok: false, data: null, expirations: [], classification: { reason: 'chain-unavailable', retryable: true, stopsPolling: false }, retryAfterSeconds: null });
    await renderChain();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('โหลดข้อมูลออปชันไม่สำเร็จ');
    await act(async () => { button('ลองใหม่').click(); });
    expect(retryExpirations).toHaveBeenCalledWith('AAPL');
    for (let index = 0; index < 4; index += 1) await act(async () => { await Promise.resolve(); });
    expect(rows()).toHaveLength(2);
  });

  it('says so when the stock has no options at all', async () => {
    loadExpirations.mockResolvedValue({ ok: true, data: { underlyingSymbol: 'AAPL', expirations: [], provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] }, expirations: [] });
    await renderChain();
    expect(container.querySelector('[data-testid="options-none"]')?.textContent).toContain('หุ้นนี้ไม่มีออปชันให้ดู');
    // An answer, not a failure: nothing to try again.
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button('ลองใหม่')).toBeUndefined();
    expect(loadChain).not.toHaveBeenCalled();
  });

  it('says it is loading until the answer arrives, never that there is no data', async () => {
    let answer!: (value: unknown) => void;
    loadExpirations.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await renderChain();
    expect(loadExpirations).toHaveBeenCalledTimes(1);
    expect(text()).toContain('วันหมดอายุ กำลังโหลด…');
    expect(text()).not.toMatch(/ยังไม่มีข้อมูล|ไม่มีออปชัน|ไม่สำเร็จ/);
    await act(async () => { answer({ ok: true, data: { underlyingSymbol: 'AAPL', expirations: [EXPIRATION], provider: 'alpaca', asOf: AS_OF, timestampKind: 'receipt', status: 'delayed', delayedMinutes: 15, warnings: [] }, expirations: [EXPIRATION] }); });
    for (let index = 0; index < 4; index += 1) await act(async () => { await Promise.resolve(); });
    expect(rows()).toHaveLength(2);
  });

  it('says the phone is offline instead of waiting forever', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await renderChain();
    expect(loadExpirations).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="options-error"]')?.textContent).toContain('ออฟไลน์อยู่');
    expect(button('ลองใหม่')).toBeDefined();
  });

  it('asks for nothing below Pro, and locks only the Elite parts for Pro', async () => {
    await renderChain('basic');
    expect(loadExpirations).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="options-chain-panel-locked"]')).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await renderChain('pro');
    expect(rows()).toHaveLength(2);
    expect(container.querySelector('[data-testid="locked-options.expected_move"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="options-oi-concentration-locked"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="options-expected-range"]')).toBeNull();
  });

  it('goes back through the page that opened it', async () => {
    await renderChain();
    click(container.querySelector('[aria-label="กลับไปบทวิเคราะห์"]')!);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
