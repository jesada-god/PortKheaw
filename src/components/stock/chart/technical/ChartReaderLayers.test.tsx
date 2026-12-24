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
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const flush = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

async function mount(overrides: Partial<React.ComponentProps<typeof TechnicalAnalysisChart>> = {}, bahtRate: number | null = null) {
  await act(async () => root.render(
    <EntitlementProvider tier="elite" authenticated trialOffer="used">
      <PriceDisplayProvider value={createPriceDisplay('USD', bahtRate ? 'THB' : 'USD', bahtRate)}><TechnicalAnalysisChart
        symbol="AAPL" interval="1D" range="1y" prices={prices} datasetKey="AAPL:1D" currentPrice={PRICE}
        priceAdjustment={resolvePriceAdjustment({ interval: '1D', requested: true, providerAdjusted: true, source: 'x' })}
        currency="$" preferences={{ ...DEFAULT_CHART_PREFERENCES, options: false }} usEquity adjusted
        onSelectInterval={() => undefined} onSelectRange={() => undefined} onToggleFavoriteInterval={() => undefined}
        onToggleFavoriteRange={() => undefined} onChartType={() => undefined} onToggle={() => undefined}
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

describe('my cost on the chart', () => {
  it('draws the real cost and measures the plan from it', async () => {
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount();
    expect(hoisted.chart!.overlaySpec.lines.find((line) => line.id === 'cost')).toMatchObject({ price: 180, side: 'left', label: 'ต้นทุน 180.00 (+14.9%)' });
    expect(at('my-cost')!.textContent).toContain('ต้นทุนของฉัน $180.00 · กำไร $268.70 (+14.93%)');
    expect(at('sr-plan-holder')!.textContent).toContain('คุณถืออยู่ ต้นทุน $180.00');
  });

  it('keeps the general wording without shares', async () => {
    await mount();
    expect(at('my-cost')).toBeNull();
    expect(hoisted.chart!.overlaySpec.lines.some((line) => line.id === 'cost')).toBe(false);
    expect(at('sr-plan-holder')!.textContent).toContain('ถ้าถืออยู่แล้ว');
  });

  it('shows only the percentage while money is hidden', async () => {
    hoisted.moneyVisible = false;
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount();
    expect(at('my-cost')!.textContent).toContain('+14.93%');
    expect(host.textContent).not.toMatch(/180\.00|268\.70/);
    expect(hoisted.chart!.overlaySpec.lines.some((line) => line.id === 'cost')).toBe(false);
  });

  it('draws nothing when a split makes the cost unknowable, or on another currency', async () => {
    answers.context = { signedIn: true, position: { status: 'split-unclear' }, alerts: [] };
    await mount();
    expect(at('my-cost')!.textContent).toContain('ยังไม่ขีดเส้นต้นทุน');
    expect(hoisted.chart!.overlaySpec.lines.some((line) => line.id === 'cost')).toBe(false);
    await mount({ currency: 'THB ' });
    expect(at('my-cost')).toBeNull();
  });
});

describe('while the page shows baht', () => {
  it('writes every price in baht, but saves the alert at the dollar price', async () => {
    hoisted.create.mockImplementation(async (input: { targetValue: number }) => ({ ok: true, alert: { id: 'new', ...input } }));
    answers.context = { signedIn: true, position: HELD, alerts: [] };
    await mount();
    const readout = at('chart-readout-ohlc')!.textContent;
    const dollars = hoisted.chart!.overlaySpec.bands.filter((band) => band.id.startsWith('zone-'));
    await mount({}, 32);
    expect(at('chart-readout-ohlc')!.textContent).not.toBe(readout);
    // Where things are drawn never moves; only what they say.
    expect(hoisted.chart!.overlaySpec.bands.filter((band) => band.id.startsWith('zone-'))).toEqual(dollars);
    expect(hoisted.chart!.overlaySpec.lines.find((line) => line.id === 'cost')).toMatchObject({ price: 180, label: 'ต้นทุน 5,760.00 (+14.9%)' });
    expect(at('my-cost')!.textContent).toContain('฿5,760.00 · กำไร ฿8,598.40 (+14.93%)');
    expect(at('sr-plan-holder')!.textContent).toContain('ต้นทุน ฿5,760.00');
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sr-zone-demand-1-alert"]')!;
    await act(async () => toggle.click());
    await flush();
    const { targetValue } = hoisted.create.mock.calls[0][0];
    expect(targetValue).toBeLessThan(PRICE);
    expect(dollars.some((band) => targetValue >= band.low && targetValue <= band.high)).toBe(true);
    // Still recognised as this zone's alert once saved.
    expect(toggle.getAttribute('aria-checked')).toBe('true');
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

  it('says there is none, or that loading failed and can be retried', async () => {
    await mount();
    expect(at('chart-news-status')!.textContent).toContain('ยังไม่มีข่าว');
    answers.news = null;
    await mount({ symbol: 'MSFT' });
    expect(at('chart-news-status')!.textContent).toContain('โหลดข่าวไม่สำเร็จ');
    answers.news = { news: [story('a', `${days[90]}T15:00:00.000Z`)] };
    await act(async () => at('chart-news-status')!.querySelector('button')!.click());
    await flush();
    expect(at('chart-news-status')!.textContent).toContain('แตะเพื่ออ่าน');
  });
});

describe('zone alerts', () => {
  const toggle = () => host.querySelector<HTMLButtonElement>('[data-testid^="sr-zone-demand-"][data-testid$="-alert"]')!;

  it('creates one ordinary price alert, then switches that same one off', async () => {
    hoisted.create.mockImplementation(async (input: { targetValue: number }) => ({ ok: true, alert: { id: 'new', ...input } }));
    hoisted.setEnabled.mockResolvedValue({ ok: true });
    await mount();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle().click());
    await flush();
    expect(hoisted.create).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'AAPL', condition: 'below', enabled: true }));
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    // Switching an alert is not selecting the zone.
    expect(toggle().closest('li')!.dataset.selected).toBe('false');
    await act(async () => toggle().click());
    await flush();
    expect(hoisted.setEnabled).toHaveBeenCalledWith('new', false);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('stays off and says why when saving fails', async () => {
    hoisted.create.mockResolvedValue({ ok: false, code: 'database', message: 'บันทึกไม่สำเร็จ' });
    await mount();
    await act(async () => toggle().click());
    await flush();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('บันทึกไม่สำเร็จ');
  });

  it('offers sign-in instead of a switch to a visitor', async () => {
    answers.context = { signedIn: false, position: { status: 'none' }, alerts: [] };
    await mount();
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
    expect(fetched.some((url) => url.includes('/candles'))).toBe(false);
    await act(async () => at('chart-compare-SPY')!.click());
    await flush();
    expect(fetched.find((url) => url.includes('/candles'))).toContain('symbol=SPY&interval=1D&range=1y&adjusted=true&session=regular');
    expect(at('chart-compare-reading-SPY')!.textContent).toContain('+24.75%');
    expect(hoisted.chart!.compareLines![0].points[0].value).toBeCloseTo(prices[0].close, 8);
    await act(async () => at('chart-compare-SPY')!.click());
    expect(hoisted.chart!.compareLines).toEqual([]);
  });

  it('reports a failed load, and does not offer a symbol against itself', async () => {
    await mount({ symbol: 'QQQ' });
    expect(at('chart-compare-QQQ')).toBeNull();
    await act(async () => at('chart-compare-SPY')!.click());
    await flush();
    expect(at('chart-compare-reading-SPY')!.textContent).toContain('โหลดไม่สำเร็จ');
  });
});

it('asks for none of this on an instrument that is not a US stock', async () => {
  await mount({ usEquity: false });
  expect(fetched).toEqual([]);
  expect(at('chart-compare')).toBeNull();
  expect(at('chart-news-status')).toBeNull();
  expect(at('chart-conditions')!.textContent).toContain('EMA 20');
});
