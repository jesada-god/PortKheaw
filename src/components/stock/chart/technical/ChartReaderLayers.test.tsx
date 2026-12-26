// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHART_PREFERENCES } from '@/src/lib/analytics/timeframe';
import { resolvePriceAdjustment } from '@/src/lib/analytics/price-adjustment';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import type { TechnicalChartHostProps } from './TechnicalChartHost';

const hoisted = vi.hoisted(() => ({
  chart: null as TechnicalChartHostProps | null, moneyVisible: true, create: vi.fn(), setEnabled: vi.fn(),
}));
vi.mock('./TechnicalChartHost', () => ({
  TechnicalChartHost: (props: TechnicalChartHostProps) => { hoisted.chart = props; return null; },
}));
vi.mock('@/src/hooks/usePortfolioPrivacy', () => ({ usePortfolioPrivacy: () => ({ visible: hoisted.moneyVisible }) }));
vi.mock('@/app/alerts/actions', () => ({ createAlertAction: hoisted.create, setAlertEnabledAction: hoisted.setEnabled }));

import { createPriceDisplay, PriceDisplayProvider } from '@/src/components/stock/price-display';
import { TechnicalAnalysisChart } from './TechnicalAnalysisChart';
import { NEWS_RETRY_DELAYS_MS } from './useChartNews';

const PRICE = 206.87;
const level = (index: number) => 205 + 8 * Math.sin(index / 5);
/** Weekdays from 6 July 2026, stamped at the New York open. */
const days: string[] = [];
for (let at = Date.UTC(2026, 6, 6); days.length < 100; at += 86_400_000) {
  if (![0, 6].includes(new Date(at).getUTCDay())) days.push(new Date(at).toISOString().slice(0, 10));
}
const prices = days.map((day, index) => {
  const close = level(index);
  const open = close - (close - level(index - 1)) * 0.5;
  return { time: Date.parse(`${day}T13:30:00Z`) / 1_000, open, high: Math.max(open, close) + 0.6, low: Math.min(open, close) - 0.6, close, volume: 1_000 };
});
const story = (id: string, publishedAt: string) => ({
  id, title: `Headline ${id}`, source: 'Newswire', publishedAt, url: 'https://example.com/a', imageUrl: null, symbols: ['AAPL'], oneLiner: `สรุป ${id}`,
});

let answers: { context: unknown; news: unknown; candles: unknown };
let host: HTMLDivElement;
let root: Root;
const fetched: string[] = [];
// Menus open at the end of the document, outside the host.
const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const flush = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

async function mount(overrides: Partial<React.ComponentProps<typeof TechnicalAnalysisChart>> = {}, bahtRate: number | null = null) {
  await act(async () => root.render(
    <EntitlementProvider tier="elite" authenticated trialOffer="used">
      <PriceDisplayProvider value={createPriceDisplay('USD', bahtRate ? 'THB' : 'USD', bahtRate)}><TechnicalAnalysisChart
        symbol="AAPL" interval="1D" range="1y" prices={prices} datasetKey="AAPL:1D" currentPrice={PRICE}
        priceAdjustment={resolvePriceAdjustment({ interval: '1D', requested: true, providerAdjusted: true, source: 'x' })}
        currency="$" preferences={{ ...DEFAULT_CHART_PREFERENCES, panelTab: 'zone' }} usEquity adjusted
        onSelectInterval={() => undefined} onSelectRange={() => undefined} onToggleFavoriteInterval={() => undefined}
        onToggleFavoriteRange={() => undefined} onChartType={() => undefined} onToggle={() => undefined} onTabChange={() => undefined}
        {...overrides}
      /></PriceDisplayProvider>
    </EntitlementProvider>,
  ));
  await flush();
}
const HELD = { status: 'held', quantity: 10, averageCost: 180, splitApplied: false, splitsChecked: true };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  hoisted.moneyVisible = true; hoisted.create.mockReset(); hoisted.setEnabled.mockReset();
  fetched.length = 0;
  answers = { context: { signedIn: true, position: { status: 'none' }, alerts: [] }, news: { news: [] }, candles: null };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input); fetched.push(url);
    const body = url.includes('/stock-context/') ? answers.context : url.includes('/news/') ? answers.news : answers.candles;
    return body ? Response.json(body) : new Response('{}', { status: 502 });
  }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const PLAN = { preferences: { ...DEFAULT_CHART_PREFERENCES, panelTab: 'plan' as const } };
const OPTIONS = { preferences: { ...DEFAULT_CHART_PREFERENCES, panelTab: 'options' as const } };
const costOnChart = () => hoisted.chart!.overlay.lines.find((line) => line.id === 'cost');
const press = async (id: string) => { await act(async () => at(id)!.click()); await flush(); };

describe('what each tab draws', () => {
  it('draws one kind of level at a time, and the price now on all of them', async () => {
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    const drawn = () => new Set(hoisted.chart!.overlay.lines.map((line) => line.id.split('-')[0]));
    await mount();
    expect(drawn()).toEqual(new Set(['zone', 'cost', 'current']));
    await mount(PLAN);
    expect(drawn()).toEqual(new Set(['plan', 'cost', 'current']));
    expect(hoisted.chart!.overlay.bands).toEqual([]);
    await mount(OPTIONS);
    expect(drawn()).toEqual(new Set(['current']));
  });

  it('leaves only the price and the chosen studies on the clean chart', async () => {
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    answers.news = { news: [story('a', `${days[90]}T15:00:00.000Z`)] };
    const onToggle = vi.fn();
    await mount({ onToggle, preferences: { ...DEFAULT_CHART_PREFERENCES, panelTab: 'clean', ema20: true, rsi: true } });
    const { overlay, newsMarkers, emaLines, rsi } = hoisted.chart!;
    expect(overlay.lines.map((line) => line.id)).toEqual(['current']);
    expect(overlay.bands).toEqual([]);
    expect(newsMarkers).toEqual([]);
    expect(emaLines.map((line) => line.id)).toContain('ema20');
    expect(rsi).not.toBeNull();
    expect(at('zone-basis')).toBeNull();
    const macd = [...at('clean-chart-panel')!.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')].find((row) => row.textContent!.startsWith('MACD'))!;
    await act(async () => macd.click());
    expect(onToggle).toHaveBeenCalledWith('macd');
  });

  it('runs every study from the first candle, using older bars it does not draw', async () => {
    const older = Array.from({ length: 600 }, (_, index) => {
      const close = level(index - 600);
      return { timestamp: prices[0].time - (600 - index) * 86_400, open: close, high: close + 1, low: close - 1, close, volume: 1_000 };
    });
    answers.candles = { data: {
      symbol: 'AAPL', provider: 'x', attemptedProviders: ['x'], requestedInterval: '1D', actualInterval: '1D', sourceInterval: '1D', requestedRange: '1y',
      actualStart: older[0].timestamp, actualEnd: older.at(-1)!.timestamp, exchangeTimezone: 'America/New_York', currency: 'USD', dataStatus: 'end-of-day',
      delayedByMinutes: null, adjusted: true, aggregated: false, cacheStatus: 'miss', candles: older, warnings: [], fallbackReason: null,
    } };
    await mount({ preferences: { ...DEFAULT_CHART_PREFERENCES, panelTab: 'clean', ema20: true, ema200: true, rsi: true, macd: true } });
    const { emaLines, rsi, macd, bars } = hoisted.chart!;
    const times = prices.map((price) => price.time);
    expect(bars.map((bar) => bar.time)).toEqual(times);
    expect(emaLines.map((line) => line.id)).toEqual(expect.arrayContaining(['ema20', 'ema200']));
    [...emaLines, rsi!, macd!].forEach((line) => expect(line.points.map((point) => point.time)).toEqual(times));
    expect(fetched.filter((url) => url.includes('period1='))).toHaveLength(1);
  });

  it('reads no older bars while every study is off', async () => {
    await mount({ preferences: { ...DEFAULT_CHART_PREFERENCES, ema20: false, ema50: false, ema100: false, ema200: false, rsi: false, macd: false } });
    expect(fetched.some((url) => url.includes('period1='))).toBe(false);
  });

  it('highlights the zone picked in the list', async () => {
    await mount();
    const row = host.querySelector<HTMLElement>('li[data-testid^="sr-zone-"]')!;
    await act(async () => row.querySelector('button')!.click());
    expect(row.dataset.selected).toBe('true');
    expect(hoisted.chart!.overlay.lines.filter((line) => line.id !== 'current' && line.pinned)).toHaveLength(1);
    await act(async () => row.querySelector('button')!.click());
    expect(row.dataset.selected).toBe('false');
  });
});

describe('the strip above the chart', () => {
  const shownBar = () => Number(at('chart-readout')!.dataset.bar);
  const newest = prices.at(-1)!.time;

  it('goes back to the newest bar with the crosshair, the tab or the timeframe', async () => {
    await mount();
    const point = async (time: number | null) => { await act(async () => hoisted.chart!.onPointBar!(time)); };
    await point(prices[40].time);
    expect(shownBar()).toBe(prices[40].time);
    await point(null);
    expect(shownBar()).toBe(newest);
    await point(prices[40].time);
    await mount(PLAN);
    expect(shownBar()).toBe(newest);
    await point(prices[40].time);
    await mount({ ...PLAN, datasetKey: 'AAPL:Week' });
    expect(shownBar()).toBe(newest);
  });

  it('says its prices are the real ones while the candles are Heikin Ashi, and offers the way back', async () => {
    const onChartType = vi.fn();
    await mount({ onChartType });
    expect(at('heikin-ashi-note')).toBeNull();
    await mount({ onChartType, preferences: { ...DEFAULT_CHART_PREFERENCES, chartType: 'heikin-ashi' } });
    expect(at('heikin-ashi-note')!.textContent).toContain('ราคาจริง');
    await act(async () => at('heikin-ashi-note')!.querySelector('button')!.click());
    expect(onChartType).toHaveBeenCalledWith('candlestick');
  });

  it('names the bars the zones come from', async () => {
    await mount();
    expect(at('zone-basis')!.textContent).toBe('โซนจากแท่งรายวัน');
    await mount({ interval: 'Week' });
    expect(at('zone-basis')!.textContent).toBe('โซนจากแท่งรายสัปดาห์ · อาจต่างจากการ์ดด้านบนที่ใช้แท่งรายวัน 1 ปี');
    await mount({ range: '5y' });
    expect(at('zone-basis')!.textContent).toContain('อาจต่างจากการ์ดด้านบนที่ใช้ช่วง 1 ปี');
  });
});

describe('my cost on the chart', () => {
  it('draws the real cost and measures the plan from it', async () => {
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount(PLAN);
    expect(costOnChart()).toMatchObject({ price: 180, tag: { text: 'ทุน  180.00' } });
    expect(at('my-cost')!.textContent).toContain('ต้นทุนของฉัน $180.00+14.93%');
    expect(at('sr-plan-holder')!.textContent).toContain('หุ้นที่ถืออยู่ ต้นทุน $180.00');
    await press('my-cost-info');
    expect(at('my-cost')!.textContent).toContain('กำไร $268.70 จาก 10 หุ้น');
    expect(at('my-cost')!.textContent).toContain('ไม่รวมปันผล');
  });

  it('keeps the general wording without shares', async () => {
    await mount(PLAN);
    expect(at('my-cost')).toBeNull();
    expect(costOnChart()).toBeUndefined();
    expect(at('sr-plan-holder')!.textContent).toContain('ถ้าถืออยู่แล้ว');
  });

  it('shows only the percentage while money is hidden', async () => {
    hoisted.moneyVisible = false;
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount(PLAN);
    await press('my-cost-info');
    expect(at('my-cost')!.textContent).toContain('+14.93%');
    expect(host.textContent).not.toMatch(/180\.00|268\.70/);
    expect(costOnChart()).toBeUndefined();
  });

  it('draws nothing when a split makes the cost unknowable, or on another currency', async () => {
    answers.context = { signedIn: true, position: { status: 'split-unclear' }, alerts: [] };
    await mount();
    expect(at('my-cost')!.textContent).toContain('ยังไม่ขีดเส้นต้นทุน');
    expect(costOnChart()).toBeUndefined();
    await mount({ currency: 'THB ' });
    expect(at('my-cost')).toBeNull();
  });
});

describe('while the page shows baht', () => {
  it('writes every price in baht, but saves the alert at the dollar price', async () => {
    hoisted.create.mockImplementation(async (input: { targetValue: number }) => ({ ok: true, alert: { id: 'new', ...input } }));
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount();
    const readout = at('chart-readout')!.textContent;
    const dollars = hoisted.chart!.overlay.bands;
    expect(dollars.length).toBeGreaterThan(0);
    await mount({}, 32);
    expect(at('chart-readout')!.textContent).not.toBe(readout);
    // Where things are drawn never moves; only what they say.
    expect(hoisted.chart!.overlay.bands).toEqual(dollars);
    expect(costOnChart()).toMatchObject({ price: 180, tag: { text: 'ทุน  5,760.00' } });
    expect(at('my-cost')!.textContent).toContain('฿5,760.00+14.93%');
    await act(async () => at('sr-zone-demand-1')!.querySelector('button')!.click());
    await press('sr-zone-demand-1-alert');
    const { targetValue } = hoisted.create.mock.calls[0][0];
    expect(targetValue).toBeLessThan(PRICE);
    expect(dollars.some((band) => targetValue >= band.low && targetValue <= band.high)).toBe(true);
    // Still recognised as this zone's alert once saved.
    expect(at('sr-zone-demand-1-alert')!.getAttribute('aria-pressed')).toBe('true');
    await mount({ ...PLAN }, 32);
    expect(at('sr-plan-holder')!.textContent).toContain('ต้นทุน ฿5,760.00');
  });
});

describe('news on the chart', () => {
  it('opens the stories of the tapped day, or of the bar beside it', async () => {
    answers.news = { news: [story('a', `${days[90]}T15:00:00.000Z`), story('b', `${days[90]}T16:00:00.000Z`), story('c', `${days[95]}T15:00:00.000Z`)] };
    await mount();
    expect(hoisted.chart!.newsMarkers!.map((pin) => pin.time)).toEqual([prices[90].time, prices[95].time]);
    await act(async () => hoisted.chart!.onTapBar!(prices[91].time));
    const panel = at('chart-news-panel')!;
    expect(panel.textContent).toContain('ข่าวในวันนั้น');
    expect(panel.textContent).toMatch(/Headline b.*สรุป b.*Newswire.*Headline a/);
    expect(panel.textContent).not.toContain('Headline c');
    await act(async () => hoisted.chart!.onTapBar!(prices[50].time));
    expect(at('chart-news-panel')).toBeNull();
  });

  it('says nothing at all when there is no news or it cannot be read', async () => {
    await mount();
    expect(hoisted.chart!.newsMarkers).toEqual([]);
    expect(host.textContent).not.toContain('ข่าว');
    answers.news = null;
    await mount({ symbol: 'MSFT' });
    expect(hoisted.chart!.newsMarkers).toEqual([]);
    expect(host.textContent).not.toContain('ข่าว');
  });

  it('tries again by itself after a failed load', async () => {
    vi.useFakeTimers();
    try {
      answers.news = null;
      await act(async () => { void mount(); await vi.advanceTimersByTimeAsync(100); });
      expect(hoisted.chart!.newsMarkers).toEqual([]);
      answers.news = { news: [story('a', `${days[90]}T15:00:00.000Z`)] };
      await act(async () => { await vi.advanceTimersByTimeAsync(NEWS_RETRY_DELAYS_MS[0] + 100); });
      expect(hoisted.chart!.newsMarkers).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
});

describe('zone alerts', () => {
  const toggle = () => host.querySelector<HTMLButtonElement>('[data-testid="sr-zone-demand-1-alert"]')!;
  const open = async () => { await act(async () => at('sr-zone-demand-1')!.querySelector('button')!.click()); };

  it('creates one ordinary price alert, then switches that same one off', async () => {
    hoisted.create.mockImplementation(async (input: { targetValue: number }) => ({ ok: true, alert: { id: 'new', ...input } }));
    hoisted.setEnabled.mockResolvedValue({ ok: true });
    await mount();
    await open();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await act(async () => toggle().click());
    await flush();
    expect(hoisted.create).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'AAPL', condition: 'below', enabled: true }));
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    // Switching an alert does not close the zone it belongs to.
    expect(at('sr-zone-demand-1')!.dataset.selected).toBe('true');
    await act(async () => toggle().click());
    await flush();
    expect(hoisted.setEnabled).toHaveBeenCalledWith('new', false);
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('stays off and says why when saving fails', async () => {
    hoisted.create.mockResolvedValue({ ok: false, code: 'database', message: 'บันทึกไม่สำเร็จ' });
    await mount();
    await open();
    await act(async () => toggle().click());
    await flush();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('บันทึกไม่สำเร็จ');
  });

  it('offers sign-in instead of a switch to a visitor', async () => {
    answers.context = { signedIn: false, position: { status: 'none' }, alerts: [] };
    await mount();
    await open();
    expect(toggle()).toBeNull();
    expect(at('sr-alert-note')!.textContent).toContain('เข้าสู่ระบบ');
  });
});

describe('SPY / QQQ', () => {
  const candles = (closes: number[]) => ({ data: {
    symbol: 'SPY', provider: 'p', attemptedProviders: [], requestedInterval: '1D', actualInterval: '1D', sourceInterval: '1D', requestedRange: '1y',
    actualStart: 1, actualEnd: 2, exchangeTimezone: 'America/New_York', currency: 'USD', dataStatus: 'cached', delayedByMinutes: null,
    adjusted: true, aggregated: false, cacheStatus: 'hit', warnings: [], fallbackReason: null,
    candles: closes.map((close, index) => ({ timestamp: prices[index].time, open: close, high: close, low: close, close, volume: 1 })),
  } });

  it('is off until asked for, then starts both from the same bar', async () => {
    answers.candles = candles(days.map((_day, index) => 400 + index));
    await mount();
    expect(fetched.some((url) => /symbol=(SPY|QQQ)/.test(url))).toBe(false);
    await press('compare-trigger');
    await press('chart-compare-SPY');
    expect(fetched.find((url) => url.includes('symbol=SPY'))).toContain('symbol=SPY&interval=1D&range=1y&adjusted=true&session=regular');
    expect(at('chart-compare-reading-SPY')!.textContent).toContain('+24.75%');
    expect(hoisted.chart!.compareLines![0].points[0].value).toBeCloseTo(prices[0].close, 8);
    await press('chart-compare-SPY');
    expect(hoisted.chart!.compareLines).toEqual([]);
  });

  it('reports a failed load, and does not offer a symbol against itself', async () => {
    await mount({ symbol: 'QQQ' });
    await press('compare-trigger');
    expect(at('chart-compare-QQQ')).toBeNull();
    await press('chart-compare-SPY');
    expect(at('chart-compare-reading-SPY')!.textContent).toContain('โหลดไม่สำเร็จ');
  });
});

it('asks for none of this on an instrument that is not a US stock', async () => {
  await mount({ usEquity: false });
  // The older bars its own EMA lines start from are the only read.
  expect(fetched.filter((url) => !(url.includes('symbol=AAPL&') && url.includes('period1=')))).toEqual([]);
  expect(at('compare-trigger')).toBeNull();
  expect(hoisted.chart!.newsMarkers).toEqual([]);
});
