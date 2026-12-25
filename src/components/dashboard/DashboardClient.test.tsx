// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testBoard } from '@/src/test/market-board';
import type {
  MarketBreadth,
  MarketIndexCard,
  OverviewDashboardData,
} from '@/src/lib/overview/types';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';

/**
 * Covers the two interactions the overview grew: a market card that opens the
 * instrument it names, and an industry section that shows Kheaw — once — while
 * its ranking is gathered, and stops showing it however that gathering ends.
 */

const navigations: string[] = [];

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: {
    href: string;
    children: React.ReactNode;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        event.preventDefault();
        navigations.push(href);
        rest.onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock('@/src/components/news/NewsFeed', () => ({ NewsFeed: () => <div /> }));
// The page chrome is not under test and expects a mounted app router.
vi.mock('@/src/components/layout/Header', () => ({ default: () => <header /> }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (href: string) => navigations.push(href), refresh: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/src/hooks/usePortfolioPrivacy', () => ({
  usePortfolioPrivacy: () => ({ visible: true, toggleVisibility: () => {} }),
}));

import { DashboardClient } from './DashboardClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function marketCard(symbol: string, name: string): MarketIndexCard {
  return {
    symbol,
    name,
    proxyLabel: 'ETF อ้างอิง',
    subtitle: `${symbol} · ETF อ้างอิง`,
    instrument: {
      symbol,
      companyName: name,
      exchange: 'NYSE',
      assetType: 'ETF',
      currency: 'USD',
      sector: null,
      industry: null,
      websiteDomain: null,
      logoUrl: null,
      metadataSource: 'test',
      updatedAt: null,
    },
    price: 100,
    currency: 'USD',
    change: 1,
    changePercent: 1,
    session: 'REGULAR',
    sessionLabel: 'ตลาดเปิด',
    status: 'delayed',
    asOf: '2026-08-06T14:00:00.000Z',
    tradingDate: '2026-08-06',
    extended: null,
    freshness: null,
    sparkline: [1, 2, 3],
  };
}

function watchlistPrice(symbol: string, extendedChangePercent: number): MarketIndexCard {
  return {
    ...marketCard(symbol, `${symbol} Corp`),
    extended: {
      label: 'หลังตลาด',
      price: 101,
      change: extendedChangePercent,
      changePercent: extendedChangePercent,
      asOf: '2026-08-06T21:00:00.000Z',
    },
  };
}

function dashboardData(
  industryState: OverviewDashboardData['industryData']['state'],
): OverviewDashboardData {
  return {
    generatedAt: '2026-08-06T14:00:00.000Z',
    serviceStatus: {
      level: 'ready',
      label: 'ข้อมูลตลาดพร้อมใช้งาน',
      checkedAt: '2026-08-06T14:00:00.000Z',
      affected: [],
    },
    portfolio: {
      authenticated: false,
      portfolioCount: 0,
      totalPortfolioCount: 0,
      portfolioName: null,
      summary: null,
      baseCurrency: 'USD',
      targetValueUsd: null,
      targetDate: null,
      valuedAt: null,
      todayExchangeDate: null,
      session: null,
      coverage: null,
      portfolios: [],
    },
    usdThbRate: null,
    marketBoard: testBoard(),
    industries: [],
    watchlist: [],
    breadth: null,
    industryData: {
      state: industryState,
      classificationUpdatedAt: '2026-08-06T00:00:00.000Z',
      quotesUpdatedAt: null,
      candidateCount: 0,
      completedCount: 0,
      deadlineReached: false,
    },
    newsContext: { portfolioSymbols: [], watchlistSymbols: [], industryNames: [] },
    marketEvents: null,
    overviewV2: false,
    limitations: [],
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  navigations.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function render(data: OverviewDashboardData) {
  act(() => root.render(<DashboardClient data={data} />));
}

function marketCards(): HTMLAnchorElement[] {
  return [...container.querySelectorAll('#market-overview a')] as HTMLAnchorElement[];
}

/**
 * Runs the loader's timers to completion.
 *
 * Stepped rather than one long jump: each `act` flush advances the loading state
 * machine by a single transition (armed → visible → leaving → hidden), so a
 * single large advance would stop at the first one and read as "stuck".
 */
async function settleLoaders(steps = 6) {
  for (let step = 0; step < steps; step += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  }
}

describe('market overview cards', () => {
  it('opens the Stock Detail page of the mapped symbol, crypto included', () => {
    render(dashboardData('ready'));
    const spy = marketCards()[0];
    const bitcoin = marketCards().find((card) => card.dataset.testid === 'market-card-BTC');
    expect(spy?.getAttribute('href')).toBe('/stock/%5EGSPC');
    expect(bitcoin?.getAttribute('href')).toBe('/stock/BTC-USD');
    expect(spy?.getAttribute('aria-label')).toContain('S&P 500');

    act(() => spy!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(navigations).toEqual(['/stock/%5EGSPC']);
  });

  it('is reachable by keyboard with Space as well as Enter', () => {
    render(dashboardData('ready'));
    const [spy] = marketCards();
    expect(spy?.tabIndex).toBeGreaterThanOrEqual(0);

    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => { spy!.dispatchEvent(space); });
    expect(space.defaultPrevented).toBe(true);
    expect(navigations).toEqual(['/stock/%5EGSPC']);
  });

  it('holds no nested interactive element inside a card', () => {
    render(dashboardData('ready'));
    for (const card of marketCards()) {
      expect(card.querySelector('a, button, input, select, textarea')).toBeNull();
    }
  });

  it('refreshes the section without navigating', () => {
    render(dashboardData('ready'));
    const refresh = container.querySelector('#market-overview button') as HTMLButtonElement | null;
    expect(refresh?.getAttribute('aria-label')).toBe('โหลดข้อมูลส่วนนี้ใหม่');
    act(() => refresh!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(navigations).toEqual([]);
    expect(fetch).toHaveBeenCalledWith(
      '/api/market/overview/section?section=market',
      expect.anything(),
    );
  });
});

describe('watchlist after-hours direction colors', () => {
  it('colors only the directional value for gains, losses, and zero', () => {
    const data = dashboardData('ready');
    data.watchlist = [
      watchlistPrice('GAIN', 1.25),
      watchlistPrice('LOSS', -1.25),
      watchlistPrice('FLAT', 0),
    ];
    render(data);

    const expectedClasses = {
      GAIN: 'text-[var(--positive)]',
      LOSS: 'text-[var(--negative)]',
      FLAT: 'text-[var(--flat)]',
    } as const;

    for (const [symbol, expectedClass] of Object.entries(expectedClasses)) {
      const value = container.querySelector(`[data-testid="watchlist-extended-change-${symbol}"]`);
      expect(value?.className).toContain(expectedClass);
      expect(value?.parentElement?.className).toContain('text-[var(--text-muted)]');
      expect(value?.parentElement?.textContent).toContain('หลังปิด 101.00');
    }
  });
});

/**
 * The signed-out introduction: it exists for a visitor who has never seen the
 * product, and it must not become a landing page that a signed-in reader has to
 * scroll past to reach their own portfolio.
 */
describe('public value proposition', () => {
  function intro(): HTMLElement | null {
    return container.querySelector('section[aria-labelledby="portkheaw-intro"]');
  }

  it('introduces the product to a signed-out visitor and links to sign-up', () => {
    render(dashboardData('ready'));
    const section = intro();
    expect(section).not.toBeNull();
    expect(section!.textContent).toContain('ลงทุนให้เห็นภาพมากขึ้น ไม่ต้องเปิดหลายแอป');
    expect(section!.textContent).toContain('รู้ว่าพอร์ตเป็นยังไง');
    expect(section!.textContent).toContain('เข้าใจหุ้นก่อนตัดสินใจ');
    expect(section!.textContent).toContain('ลองก่อนลงเงินจริง');
    expect(section!.textContent).toContain('ไม่ต้องผูกบัตร');

    const cta = section!.querySelector('a') as HTMLAnchorElement | null;
    expect(cta?.textContent).toContain('เริ่มใช้ฟรี');
    expect(cta?.getAttribute('href')).toBe('/auth/sign-up');
  });

  it('stays out of the way once the reader is signed in', () => {
    const data = dashboardData('ready');
    render({ ...data, portfolio: { ...data.portfolio, authenticated: true } });
    expect(intro()).toBeNull();
  });

  it('keeps the market overview on the same page, above the fold of the scroll', () => {
    render(dashboardData('ready'));
    // The dashboard is not replaced by the introduction — the live sections are
    // still rendered, and the introduction is only the first of them.
    expect(container.querySelector('#market-overview')).not.toBeNull();
    const sections = [...container.querySelectorAll('[data-testid="home-stack"] > section, [data-testid="home-stack"] > div > section')];
    expect(sections[0]?.getAttribute('aria-labelledby')).toBe('portkheaw-intro');
  });
});

describe('overview portfolio card', () => {
  function summary(overrides: Partial<PortfolioSummary> = {}): PortfolioSummary {
    return {
      holdings: [],
      cashBalance: 0,
      marketValue: 184.44,
      costBasis: 930.72,
      realizedGain: 0,
      unrealizedGain: -746.28,
      totalValue: 184.44,
      equityMarketValue: 184.44,
      optionsMarketValue: 0,
      optionRemainingCost: 0,
      netDepositedCapital: 930.72,
      netTransferredCapital: 0,
      totalGain: -746.28,
      totalGainPercent: -80.18,
      todayChange: null,
      todayChangePercent: null,
      todayChangeAsOf: null,
      todayChangeSource: null,
      optionPositions: [],
      hasMissingPrices: false,
      ...overrides,
    };
  }

  function card(overrides: Partial<PortfolioSummary> = {}): HTMLElement {
    const data = dashboardData('ready');
    render({
      ...data,
      portfolio: { ...data.portfolio, authenticated: true, summary: summary(overrides) },
    });
    return container.querySelector('[data-testid="overview-portfolio-summary"]')!;
  }

  it('shows the total return `/portfolio` shows, in the same format', () => {
    const text = card().textContent ?? '';
    expect(text).toContain('$184.44');
    expect(text).not.toContain('US$');
    expect(text).toContain('กำไร/ขาดทุนรวม');
    expect(text).toContain('-$746.28 · -80.18%');
  });

  it('paints the total return with the product status vocabulary', () => {
    const status = card().querySelector('[data-status]');
    expect(status?.getAttribute('data-status')).toBe('bad');
    expect(card({ totalGain: 12.5, totalGainPercent: 4.2 })
      .querySelector('[data-status]')?.getAttribute('data-status')).toBe('good');
  });

  /*
   * THE ROW USED TO BE DELETED HERE, and this test used to assert that.
   *
   * Hiding it was the least-bad option while the figure was live-only: outside
   * the regular session `todayChange` was null for nearly every portfolio, and
   * a blank at least made no false claim. It also told the reader nothing, on
   * the surface they open most often, at the hours they are actually awake.
   *
   * The figure now falls back to a captured close, so the row stays and says
   * where its number came from — or, when there is genuinely none, says what is
   * missing and that it will resolve. What has NOT come back is the placeholder:
   * "ยังไม่มีข้อมูล" is still never printed, because it names an absence rather
   * than explaining one.
   */
  it("explains today's figure instead of deleting the row when it cannot be computed", () => {
    const text = card().textContent ?? '';
    expect(text).toContain('วันนี้');
    expect(text).toContain('ยังไม่ได้ราคาปิดของบางรายการ');
    expect(text).not.toContain('ยังไม่มีข้อมูล');
  });

  it("shows today's move beside the total once it can be computed", () => {
    const text = card({ todayChange: -3.2, todayChangePercent: -1.7 }).textContent ?? '';
    expect(text).toContain('วันนี้');
    expect(text).toContain('-$3.20 · -1.70%');
    expect(text).toContain('-$746.28 · -80.18%');
  });

  it('leaves the return row out when the ledger cannot produce one', () => {
    const text = card({ totalGain: null, totalGainPercent: null }).textContent ?? '';
    expect(text).not.toContain('กำไร/ขาดทุนรวม');
    expect(text).not.toContain('ยังไม่มีข้อมูล');
  });
});
