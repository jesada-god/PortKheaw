// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** One made-up account, as the server would hold it. */
let account: Record<string, unknown>;
let language: string | null;
let writes: string[][];
let refuse: number | null;
let root: Root | null = null;

type Modules = Awaited<ReturnType<typeof load>>;
async function load() {
  const [sync, theme, client, chart, lines, fee, bubbles, draft, store] = await Promise.all([
    import('@/src/components/layout/AccountSync'), import('@/src/themes/ThemeProvider'), import('./client'),
    import('@/src/components/stock/chart/technical/useChartPreferences'), import('@/src/lib/stock-detail/drawn-lines'),
    import('@/src/lib/portfolio/option-fee'), import('@/src/components/stock-bubbles/current-stock'),
    import('@/src/lib/options-simulator/draft'), import('@/src/store/useStore'),
  ]);
  return { ...sync, ...theme, ...client, ...chart, ...lines, ...fee, ...bubbles, ...draft, ...store };
}
let press: ReturnType<Modules['useTheme']>;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const comeBack = async () => { await act(async () => { document.dispatchEvent(new Event('visibilitychange')); }); await settle(); };
const shown = () => [document.documentElement.dataset.theme, document.documentElement.dataset.appearance];

/** Leaves the device before and opens another: its own storage and its own copy of the code. */
async function openDevice(options: { authenticated?: boolean; premium?: boolean; stored?: Record<string, unknown>; ready?: (m: Modules) => void } = {}) {
  if (root) await act(async () => root!.unmount());
  vi.resetModules();
  window.localStorage.clear();
  for (const [key, value] of Object.entries(options.stored ?? {})) window.localStorage.setItem(key, JSON.stringify(value));
  const m = await load();
  options.ready?.(m);
  function Probe() { press = m.useTheme(); return null; }
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(<m.ThemeProvider premiumThemesAllowed={options.premium ?? true}>
      <Probe /><m.AccountSync authenticated={options.authenticated ?? true} />
    </m.ThemeProvider>);
  });
  await settle();
  return m;
}

beforeEach(() => {
  account = {}; language = 'th'; writes = []; refuse = null; refresh.mockReset();
  document.cookie = 'pk-lang=th; Path=/';
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (refuse) return new Response('{}', { status: refuse });
    if (init?.method === 'PUT') {
      const { items } = JSON.parse(String(init.body)) as { items: { key: string; value: unknown }[] };
      writes.push(items.map(({ key }) => key));
      for (const { key, value } of items) account[key] = value;
      return Response.json({ data: { saved: true } });
    }
    return Response.json({ data: { items: Object.entries(account).map(([key, value]) => ({ key, value })), language } });
  }));
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const line = { id: 'option:A', price: 100, label: 'Call', optionType: 'call' as const, expiration: null, visible: true };

describe('one account on two devices', () => {
  it('shows on the second everything set on the first', async () => {
    const pc = await openDevice();
    await act(async () => { press.setTheme('cosmic'); });
    await act(async () => { press.setAppearance('dark'); });
    pc.updateChartPreferences((previous) => ({ ...previous, rsi: true, selectedInterval: 'Week', selectedRange: '5y' }));
    pc.toggleDrawnLines('AAPL', [line]);
    pc.writeStoredFee('1.25');
    pc.rememberOnAccount('motion', 'reduce');
    pc.sendDraft({ symbol: 'TSLA', legs: [] });
    await act(async () => { await pc.sendUnsaved(); });

    const phone = await openDevice({ stored: { 'portkheaw-theme-preferences': { theme: 'orchid', appearance: 'light' } } });
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('nexora.chart.preferences.v2')!)).toMatchObject({ rsi: true, selectedInterval: 'Week' }));
    expect(shown()).toEqual(['cosmic', 'dark']);
    expect(phone.readDrawnLines('AAPL')).toEqual([line]);
    expect(phone.readStoredFee()).toBe('1.25');
    expect(phone.useStore.getState().motionPreference).toBe('reduce');
    expect(JSON.parse(localStorage.getItem(phone.DRAFT_STORAGE_KEY)!)).toMatchObject({ symbol: 'TSLA' });
  });

  it('picks up a change made elsewhere on coming back to an open tab', async () => {
    await openDevice();
    account.theme = 'orchid'; account.appearance = 'dark';
    await comeBack();
    expect(shown()).toEqual(['orchid', 'dark']);
  });

  it('leaves an account that never chose as each browser had it, and never writes on its own', async () => {
    await openDevice({ stored: { 'portkheaw-theme-preferences': { theme: 'bitswap', appearance: 'dark' }, options_default_fee: 2 } });
    await comeBack();
    expect(shown()).toEqual(['bitswap', 'dark']);
    expect(writes).toEqual([]);
  });

  it('asks and tells the account nothing while signed out', async () => {
    const m = await openDevice({ authenticated: false });
    await act(async () => { press.setTheme('cosmic'); });
    m.writeStoredFee('3');
    await comeBack();
    expect(fetch).not.toHaveBeenCalled();
    expect(m.readStoredFee()).toBe('3');
  });

  it('holds back a paid theme without the plan, but does not erase it from the account', async () => {
    account = { theme: 'cosmic', appearance: 'dark' };
    await openDevice({ premium: false });
    expect(shown()).toEqual(['portkheaw', 'dark']);
    await act(async () => { press.setAppearance('light'); });
    await settle();
    expect(account).toEqual({ theme: 'cosmic', appearance: 'light' });
  });

  it('keeps a change whose save failed, and sends it on the next visit', async () => {
    account = { theme: 'orchid', appearance: 'light' };
    await openDevice();
    refuse = 503;
    await act(async () => { press.setTheme('cosmic'); });
    await comeBack();
    expect(shown()[0]).toBe('cosmic');
    refuse = null;
    await comeBack();
    expect(shown()[0]).toBe('cosmic');
    expect(account.theme).toBe('cosmic');
  });

  it('does not let a slow read undo a change made while it was in flight', async () => {
    await openDevice();
    let answer: (response: Response) => void = () => {};
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { press.setTheme('cosmic'); });
    await settle();
    await act(async () => { answer(Response.json({ data: { items: [{ key: 'theme', value: 'orchid' }], language: null } })); });
    await settle();
    expect(shown()[0]).toBe('cosmic');
  });

  it('follows a language chosen on another device', async () => {
    language = 'en';
    await openDevice();
    expect(document.cookie).toContain('pk-lang=en');
    expect(refresh).toHaveBeenCalledTimes(1);
    await comeBack();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('clears a draft that was finished elsewhere', async () => {
    const m = await openDevice({ stored: { 'nexora-options-simulator-draft-v1': { symbol: 'TSLA' } } });
    account['simulator-draft'] = null;
    await comeBack();
    expect(localStorage.getItem(m.DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('ignores values it cannot use', async () => {
    account = { theme: 7, appearance: 'sepia', chart: 'x', 'option-fee': '<b>', motion: {}, 'recent-stocks': [null, { symbol: 4 }], 'strike-lines:AAPL': { a: 1 }, 'simulator-draft': 'x' };
    const m = await openDevice();
    expect(shown()).toEqual(['portkheaw', 'light']);
    expect(m.readStoredFee()).toBeNull();
    expect(m.readDrawnLines('AAPL')).toEqual([]);
    expect(localStorage.getItem(m.DRAFT_STORAGE_KEY)).toBeNull();
  });
});

describe('recently viewed stocks', () => {
  const symbols = (value: unknown) => (value as { symbol: string }[]).map((stock) => stock.symbol);
  /** The real bubbles, whose file only runs in a browser. */
  async function withBubbles(m: Modules, viewing: string | null = null) {
    await import('@/src/components/stock-bubbles/stock-bubbles.js');
    const bubbles = window.StockBubbles!.create({ storageKey: 'stock-bubbles', viewing, onChange: () => m.recentStocksChanged() });
    m.attachBubbles(bubbles);
    return bubbles;
  }

  it('adds a stock opened from a link to the account list, not over it', async () => {
    account['recent-stocks'] = [{ symbol: 'NVDA' }, { symbol: 'KO' }];
    const m = await openDevice({
      stored: { 'stock-bubbles': { side: 'left', homeY: 9, list: [{ symbol: 'OLD' }] } },
      ready: (modules) => modules.viewStock({ symbol: 'AAPL', name: 'Apple' }),
    });
    const bubbles = await withBubbles(m, 'AAPL');
    m.viewStock({ symbol: 'AAPL', name: 'Apple' });
    m.leaveStock();
    await act(async () => { await m.sendUnsaved(); });
    expect(bubbles.symbols()).toEqual(['AAPL', 'NVDA', 'KO']);
    expect(symbols(account['recent-stocks'])).toEqual(['AAPL', 'NVDA', 'KO']);
  });

  it('shows and drops bubbles as the account does, and sends nothing back', async () => {
    const m = await openDevice();
    const bubbles = await withBubbles(m);
    account['recent-stocks'] = [{ symbol: 'NVDA' }, { symbol: 'KO' }];
    await comeBack();
    expect(bubbles.symbols()).toEqual(['NVDA', 'KO']);
    account['recent-stocks'] = [{ symbol: 'KO' }];
    await comeBack();
    expect(bubbles.symbols()).toEqual(['KO']);
    expect(writes).toEqual([]);
  });

  it('empties the screen but not the account on sign-out', async () => {
    account['recent-stocks'] = [{ symbol: 'NVDA' }];
    const m = await openDevice();
    const bubbles = await withBubbles(m);
    m.clearStockBubbles();
    await act(async () => { await m.sendUnsaved(); });
    expect(bubbles.symbols()).toEqual([]);
    expect(symbols(account['recent-stocks'])).toEqual(['NVDA']);
  });
});
