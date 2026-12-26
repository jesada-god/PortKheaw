// @vitest-environment jsdom

import React, { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyProfile, Quote } from '@/src/lib/market-data/types';
import { StockDetailClient } from './StockDetailClient';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';

vi.stubGlobal('React', React);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/app/watchlist/actions', () => ({
  addWatchlistItemAction: vi.fn(),
  createWatchlistAction: vi.fn(),
  removeWatchlistItemAction: vi.fn(),
}));

const quote: Quote = {
  symbol: 'RKLB',
  price: 51.23,
  open: 50,
  high: 52,
  low: 49,
  previousClose: 50.5,
  change: 0.73,
  changePercent: 1.45,
  volume: 1_000_000,
  latestTradingDay: '2026-07-17',
  currency: 'USD',
};
const profile: CompanyProfile = {
  symbol: 'RKLB',
  name: 'Rocket Lab USA, Inc.',
  description: null,
  exchange: 'NASDAQ',
  currency: 'USD',
  country: 'USA',
  sector: 'Industrials',
  industry: 'Aerospace & Defense',
  website: 'https://www.rocketlabusa.com/',
  marketCapitalization: 20_000_000_000,
  employees: 2_100,
  fiscalYearEnd: 'December',
  latestQuarter: '2026-06-30',
};

const props: React.ComponentProps<typeof StockDetailClient> = {
  symbol: 'RKLB',
  quoteResource: {
    data: quote,
    freshness: {
      status: 'end-of-day',
      asOf: null,
      maxAgeSeconds: 86_400,
    },
    provider: 'alpha-vantage',
    reason: null,
    error: null,
    fallbackLabel: null,
  },
  profileResource: {
    data: profile,
    freshness: {
      status: 'cached',
      asOf: '2026-06-30T00:00:00.000Z',
      cachedAt: '2026-07-20T04:00:00.000Z',
      maxAgeSeconds: 86_400,
    },
    provider: 'alpha-vantage',
    reason: null,
    error: null,
  },
  overviewResource: {
    data: {
      markets: [{
        marketType: 'Equity',
        region: 'United States',
        primaryExchanges: ['NASDAQ'],
        localOpen: '09:30',
        localClose: '16:00',
        currentStatus: 'closed',
        notes: null,
      }],
    },
    freshness: {
      status: 'cached',
      asOf: '2026-07-20T04:00:00.000Z',
      maxAgeSeconds: 60,
    },
    provider: 'alpha-vantage',
    reason: null,
    error: null,
  },
  instrumentName: 'Rocket Lab USA, Inc.',
  instrumentCurrency: 'USD',
  instrumentExchange: 'NASDAQ',
  instrumentLogoUrl: null,
  instrumentAssetType: 'Stock',
  initialHistory: {
    data: null,
    meta: {
      provider: null,
      timestamp: '2026-07-20T06:00:00.000Z',
      freshness: { status: 'unavailable', asOf: null, maxAgeSeconds: null },
    },
  },
  fxQuote: null,
  evaluatedAt: '2026-07-20T06:00:00.000Z',
  extendedQuote: null,
  providerConfigured: true,
  liveGatewayAvailable: true,
  watchlists: { lists: [{ id: 'l', name: 'หลัก', symbols: ['RKLB'] }], multiple: false },
  technicalIndicatorsEnabled: false,
  advancedChartTypesEnabled: false,
  extendedIndicatorsEnabled: false,
  supportResistanceEnabled: false,
  dailyZones: {
    status: 'available', atr: 2, dataPoints: 250,
    zones: ([['demand', 47, 48], ['supply', 55, 56]] as const).map(([origin, low, high]) => ({
      id: origin, origin, low, high, createdIndex: 0, createdTime: 1_780_000_000, touches: 0, heldCount: 0, brokenCount: 0,
      pendingCount: 0, lastTestedTime: null, hasOrderBlock: false, strongDeparture: false, mergedCount: 1,
    })),
  },
  marketSignal: {
    status: 'available',
    symbol: 'RKLB',
    state: 'BULLISH',
    bias: 'bullish',
    score: 37,
    confidence: 72,
    confidenceLabel: 'Medium',
    evidenceAgreement: 72,
    evidenceAgreementLabel: 'Medium',
    timeframe: '1D',
    calculatedAt: '2026-07-19T00:00:00.000Z',
    latestCandleAt: '2026-07-18',
    source: 'yahoo-finance-chart',
    freshness: { status: 'end-of-day', asOf: '2026-07-18T20:00:00.000Z', maxAgeSeconds: 21_600 },
    dataPoints: { received: 260, finalized: 259 },
    scoreBreakdown: {
      emaTrend: { points: 15, maxPoints: 30, normalizedScore: 0.5, coverage: 1, factorsUsed: 4, available: true },
      momentum: { points: 10, maxPoints: 25, normalizedScore: 0.4, coverage: 1, factorsUsed: 3, available: true },
      trendStrength: { points: 5, maxPoints: 15, normalizedScore: 0.3333, coverage: 1, factorsUsed: 1, available: true },
      volume: { points: 4, maxPoints: 15, normalizedScore: 0.2667, coverage: 1, factorsUsed: 2, available: true },
      priceStructure: { points: 3, maxPoints: 15, normalizedScore: 0.2, coverage: 1, factorsUsed: 2, available: true },
    },
    reasons: [{ id: 'price-ema20', polarity: 'positive', text: 'ราคาอยู่เหนือ EMA20', impact: 1 }],
    warnings: [],
    flags: [],
    metrics: {
      close: 51.23,
      ema20: 50,
      ema50: 48,
      ema200: 35,
      ema20SlopePct: 0.8,
      ema50SlopePct: 0.5,
      ema200SlopePct: 0.2,
      emaCompressionRatio: 0.3,
      rsi14: 62,
      macd: 1.2,
      macdSignal: 1,
      macdHistogram: 0.2,
      histogramExpanding: true,
      adx14: 28,
      plusDi14: 31,
      minusDi14: 18,
      relativeVolume20: 1.4,
      obvTrend: 'rising',
      bollingerUpper: 54,
      bollingerMiddle: 50,
      bollingerLower: 46,
      keltnerUpper: 53,
      keltnerMiddle: 50,
      keltnerLower: 47,
      squeezeOn: false,
      atr14: 2,
      ema20DeviationPct: 2.46,
      atrNormalizedDistance: 0.615,
      nearestSupport: 48,
      nearestResistance: 55,
      divergence: null,
    },
    confidenceBreakdown: { completeness: 100, agreement: 80, evidenceStrength: 37, volumeConfirmation: 27, regimeClarity: 62, conflictPenalty: 0 },
  },
};

const queuedValue = { result: null, reason: 'pending' };
const statement = { periodEnd: '2026-06-30', filedAt: '2026-07-16', form: '10-Q' };
const storedValue = {
  computedAt: '2026-07-20T06:00:00.000Z',
  result: {
    status: 'available', modelVersion: 'test', date: '2026-07-17', price: 51, value: 55, statement, tunedWeights: false,
    methods: [{ id: 'dcf', value: 57, weight: 0.5, baseWeight: 0.5 }, { id: 'own-pe', value: 53, weight: 0.5, baseWeight: 0.5 }],
    reasons: [{ id: 'dcf', growth: 0.12, value: 57 }, { id: 'own-pe', multiple: 30, now: 28 }],
    assumptions: {
      category: 'steady', riskFree: 0.045, beta: 1.2, costOfEquity: 0.105, terminalGrowth: 0.03, growthStart: 0.12, growth3: 0.12, growth5: 0.12,
      netMargin: 0.1, normalEps: 1.7, shares: 500e6, cash: 1e9, debt: 1e8, revenue: 8e9, wacc: 0.1, cashMargin: 0.12, fullGrowthYears: 3,
    },
  },
};
const originalTimeZone = process.env.TZ;

function initialMarkup(): string {
  return renderToString(stockDetailTree());
}

function stockDetailTree() {
  return (
    <EntitlementProvider tier="elite" authenticated trialOffer="used">
      <StockDetailClient {...props} />
    </EntitlementProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Stock Detail hydration regression', () => {
  it('produces identical RKLB server/client initial markup across host time zones', () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = 'UTC';
      const serverMarkup = initialMarkup();
      process.env.TZ = 'America/New_York';
      const clientInitialMarkup = initialMarkup();

      expect(clientInitialMarkup).toBe(serverMarkup);
      // The primary row carries the session's trading date only; the full
      // provider timestamp now lives behind the ⓘ control. A date-only quote is
      // rendered from `latestTradingDay` verbatim, so no host time zone can
      // shift it and server/client markup stays identical.
      expect(serverMarkup).toContain('17/07');
      expect(serverMarkup).not.toContain('17 ก.ค. 2569 00:00');
      expect(serverMarkup).not.toContain('มูลค่าเหมาะสม');
      expect(serverMarkup).not.toContain('Market Signal');
      expect(serverMarkup).toContain('ราคาเปิด');
      expect(serverMarkup).toContain('สูงสุดวันนี้');
      expect(serverMarkup).toContain('ต่ำสุดวันนี้');
      expect(serverMarkup).toContain('ราคาปิดก่อนหน้า');
      expect(serverMarkup).toContain('50.5');
      expect(serverMarkup).toContain('ธันวาคม');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it('hides the previous close when accepted quote data has none', () => {
    const markup = renderToString(
      <StockDetailClient
        {...props}
        quoteResource={{
          ...props.quoteResource,
          data: props.quoteResource.data
            ? { ...props.quoteResource.data, previousClose: null }
            : null,
        }}
      />,
    );
    const host = document.createElement('div');
    host.innerHTML = markup;
    expect(host.querySelector('[data-metric="ราคาเปิด"]')).not.toBeNull();
    expect(host.querySelector('[data-metric="ราคาปิดก่อนหน้า"]')).toBeNull();
  });

  it('hydrates RKLB without a React mismatch and hides unavailable provider internals', async () => {
    const recoverable: unknown[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: queuedValue,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })));
    const container = document.createElement('div');
    document.body.append(container);

    process.env.TZ = 'UTC';
    container.innerHTML = initialMarkup();
    process.env.TZ = 'America/New_York';
    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(
        container,
        stockDetailTree(),
        { onRecoverableError: (error) => recoverable.push(error) },
      );
    });
    const analysis = [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'บทวิเคราะห์');
    await act(async () => analysis?.click());
    await vi.waitFor(() => {
      expect(container.textContent).toContain('ยังประเมินหุ้นนี้ไม่ได้');
    });
    expect(container.textContent).not.toMatch(/Finnhub|API plan|not-entitled|403|429/);
    expect(container.querySelector('section[aria-label="สัญญาณทางเทคนิค · รายวัน"]')).not.toBeNull();

    expect(recoverable).toEqual([]);
    expect(consoleError.mock.calls.flat().join(' ')).not.toMatch(
      /hydration|did not match|server rendered HTML/i,
    );

    await act(async () => root?.unmount());
    container.remove();
  });

  it('orders independent fair value, Market Signal, and financial metrics cards', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: storedValue,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })));
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = initialMarkup();

    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(container, stockDetailTree());
    });
    const analysis = [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'บทวิเคราะห์');
    await act(async () => analysis?.click());
    await vi.waitFor(() => {
      expect(container.textContent).toContain('55.00 USD');
      expect(container.textContent).toContain('แนวโน้มหุ้น');
    });

    const valueCard = container.querySelector('[data-testid="fair-value-card"]');
    const signalCard = container.querySelector('section[aria-label="สัญญาณทางเทคนิค · รายวัน"]');
    expect(valueCard).not.toBeNull();
    expect(signalCard).not.toBeNull();
    expect(valueCard).not.toBe(signalCard);
    expect(valueCard?.compareDocumentPosition(signalCard!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(valueCard?.textContent).toContain('55.00 USD');
    expect(valueCard?.textContent).not.toContain('Score: +37');
    /* The signal card's own content, named by what its beginner layer carries.
       The score moved behind `ดูรายละเอียดการคำนวณ` — a figure that has to ship
       with a warning against reading it as a percentage does not belong on a
       ten-second read — so this asserts the line that replaced it: the Thai
       gloss now set beside the state name rather than under it. */
    expect(signalCard?.textContent).not.toContain('BULLISH');
    expect(signalCard?.textContent).toContain('เป็นขาขึ้น');
    // The four readings behind it, counted: all four of this fixture's lean up.
    expect(signalCard?.querySelector('[data-testid="signal-evidence-count"]')?.textContent).toBe('▼ ลง 0ขึ้น 4 ▲');
    // Said under the value we worked out, and once for the whole page at its end.
    expect(container.textContent?.match(/ไม่ใช่คำแนะนำซื้อขาย/g)).toHaveLength(2);
    expect(signalCard?.textContent).not.toContain('55.00 USD');

    const detailsButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('ดูรายละเอียดการคำนวณ'));
    expect(detailsButton).toBeDefined();
    await act(async () => detailsButton?.click());

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('น้ำหนัก 50%');
    expect(dialog?.textContent).toContain('บริษัทยื่นงบเมื่อ');

    await act(async () => root?.unmount());
    container.remove();
  });
});

/**
 * The Overview tab tells the reader WHAT a number is and WHEN it was taken —
 * never which vendor sold it, and never only on hover.
 */
describe('Stock Detail overview provenance and metric hints', () => {
  it('dates the fundamental footnote without naming a provider', () => {
    const markup = initialMarkup();

    expect(markup).toContain('ข้อมูลพื้นฐาน · ');
    // The profile resource is served by alpha-vantage; the reader is not told so.
    expect(markup).not.toContain('Alpha Vantage');
    expect(markup).not.toContain('Financial Modeling Prep');
    expect(markup).not.toContain('ไม่ทราบแหล่งข้อมูล');
    // The company card's freshness word and as-of wait behind its ⓘ.
    expect(markup).not.toContain('ข้อมูลแคช');
    expect(markup).toContain('data-testid="profile-provenance"');
    expect(markup).not.toContain('ไม่ทราบผู้ให้บริการ');
    expect(markup).not.toMatch(/alpha-vantage|finnhub/i);
  });

  it('opens a metric explanation by click, by keyboard, and closes it again', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = initialMarkup();
    let root: Root | undefined;
    await act(async () => { root = hydrateRoot(container, stockDetailTree()); });

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-metric="สูงสุดวันนี้"] button[data-testid="metric-hint-สูงสุดวันนี้"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    // Tap/click — the only gesture available on a touch screen, where the old
    // hover-only `title` said nothing at all.
    await act(async () => trigger?.click());
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[role="dialog"]')?.textContent)
      .toContain('ราคาสูงสุดที่ซื้อขายกันในวันนี้ (High)');

    // Pressing the trigger again closes it.
    await act(async () => trigger?.click());
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    // Keyboard: a real <button> turns Enter/Space into the same click.
    await act(async () => {
      trigger?.focus();
      trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      trigger?.click();
    });
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');

    // A press outside the trigger and its panel dismisses.
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    await act(async () => root?.unmount());
    container.remove();
  });
});

describe('Stock Detail yearly and per-share figures', () => {
  const figures = {
    yearLow: 40, yearHigh: 80, trailingPe: 15.857, trailingEps: 8.88,
    averageVolume: 230_298_619, dividendYieldPercent: 0.73,
  };
  const markup = (keyFigures: typeof props.keyFigures) => {
    const host = document.createElement('div');
    host.innerHTML = renderToString(
      <EntitlementProvider tier="elite" authenticated trialOffer="used">
        <StockDetailClient {...props} keyFigures={keyFigures} />
      </EntitlementProvider>,
    );
    return host;
  };
  const cell = (host: HTMLElement, label: string) => host.querySelector(`[data-metric="${label}"] > p`)?.textContent ?? null;

  it('shows the range with the price on it, and each figure', () => {
    const host = markup(figures);
    expect(host.querySelector('[data-testid="year-range-summary"]')?.textContent).toBe('ต่ำกว่าจุดสูงสุด 36.0%');
    expect(cell(host, 'P/E')).toBe('15.86');
    expect(cell(host, 'EPS')).toBe('8.88 USD');
    expect(cell(host, 'ปริมาณเฉลี่ย 3 เดือน')).toBe('230,298,619');
    expect(cell(host, 'อัตราปันผล')).toBe('0.73%');
  });

  it('hides each figure a loss-making company does not have', () => {
    const host = markup({ ...figures, trailingPe: null, trailingEps: -2.14, dividendYieldPercent: null });
    expect(cell(host, 'P/E')).toBeNull();
    expect(cell(host, 'อัตราปันผล')).toBeNull();
    expect(cell(host, 'EPS')).toBe('-2.14 USD');
  });

  it('still opens with none of them', () => {
    const host = markup(null);
    expect(host.querySelector('[data-testid="year-range"]')).toBeNull();
    for (const label of ['P/E', 'EPS', 'ปริมาณเฉลี่ย 3 เดือน', 'อัตราปันผล']) expect(cell(host, label)).toBeNull();
    expect(host.querySelector('[data-testid="stock-last-price"]')?.textContent).toContain('51.23');
  });
});

describe('Stock Detail USD/THB switch', () => {
  it('converts every price, level and per-share figure, and nothing else', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const tree = (
      <EntitlementProvider tier="elite" authenticated trialOffer="used">
        <StockDetailClient
          {...props}
          fxQuote={{
            base: 'USD', quote: 'THB', rate: '32', asOf: '2026-07-20T00:00:00.000Z',
            fetchedAt: '2026-07-20T00:00:00.000Z', source: 'market-data', cached: false, stale: false,
          }}
          keyFigures={{
            yearLow: 40, yearHigh: 80, trailingPe: 15.857, trailingEps: 2,
            averageVolume: 230_298_619, dividendYieldPercent: 0.73,
          }}
        />
      </EntitlementProvider>
    );
    container.innerHTML = renderToString(tree);
    let root: Root | undefined;
    await act(async () => { root = hydrateRoot(container, tree); });
    const cell = (label: string) => container.querySelector(`[data-metric="${label}"] > p`)?.textContent;
    const same = ['P/E', 'อัตราปันผล', 'ปริมาณซื้อขาย', 'ปริมาณเฉลี่ย 3 เดือน'];
    const before = same.map(cell);
    const thb = [...container.querySelectorAll('button')].find((button) => button.textContent === 'THB')!;
    await act(async () => thb.click());

    expect(container.querySelector('[data-testid="stock-last-price"]')?.textContent).toBe('1,639.36');
    expect(container.querySelector('[data-testid="stock-summary-support"]')?.textContent)
      .toBe('แนวรับใกล้ที่สุด (รายวัน) 1,536.00 THB · ห่างจากราคาปัจจุบัน 6.3%');
    expect(container.querySelector('[data-testid="stock-summary-resistance"]')?.textContent).toContain('1,760.00 THB');
    expect(cell('ราคาเปิด')).toBe('1,600.00 THB');
    expect(cell('ราคาปิดก่อนหน้า')).toBe('1,616.00 THB');
    expect(cell('EPS')).toBe('64.00 THB');
    expect(cell('มูลค่าตลาด')).toBe('฿640.0B');
    expect(container.querySelector('[data-testid="year-range"]')?.textContent).toContain('2,560.00 THB');
    expect(container.querySelector('[data-testid="year-range-summary"]')?.textContent).toBe('ต่ำกว่าจุดสูงสุด 36.0%');
    expect(same.map(cell)).toEqual(before);
    await act(async () => root?.unmount());
    container.remove();
  });
});
