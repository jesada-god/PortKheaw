// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARKET_STATUS_INPUTS } from '@/src/config/market-status';
import { MARKET_ASSETS } from '@/src/lib/overview/market-assets';
import type { MarketIndexCard } from '@/src/lib/overview/types';
import type { OvIndexKey, OvIndexReading, OvMarketSnapshot } from '@/src/lib/market-overview/types';
import { MarketTodayStrip, marketTodaySentence } from './MarketTodaySection';

/*
  A plain anchor, with the navigation swallowed. jsdom cannot follow a link and
  prints "Not implemented: navigation" when one is activated — which the Space
  test does on purpose — so the click is recorded and stopped here.
*/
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
        rest.onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

/**
 * THE STRIP, RENDERED.
 *
 * Everything asserted here failed silently once already, and in the same shape:
 * a field that the pipeline carried end to end and the cell never printed. A
 * contract test that greps the source would have passed on all of it — the
 * strings were in the types, in the config and in the props. Only mounting the
 * component and reading `textContent` catches a value that arrives and is
 * dropped, so that is what these do.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** A snapshot built from the real input table, so a config change reaches it. */
function snapshot(overrides: Partial<Record<OvIndexKey, Partial<OvIndexReading>>> = {}): OvMarketSnapshot {
  const readings = Object.fromEntries(MARKET_STATUS_INPUTS.map((input) => [
    input.key,
    {
      key: input.key,
      symbol: input.symbol,
      labelTh: input.labelTh,
      proxyLabelTh: input.proxyLabelTh,
      value: 100,
      comparisonClose: 99,
      changePercent: 1.0101,
      asOf: '2026-09-01T20:00:00.000Z',
      ...overrides[input.key],
    } satisfies OvIndexReading,
  ])) as Record<OvIndexKey, OvIndexReading>;
  return {
    readings,
    status: 'up',
    availability: 'available',
    regime: 'risk_on',
    regimeReasons: [],
    missing: [],
    session: 'CLOSED',
    sessionDate: '2026-09-01',
    evaluatedAt: '2026-09-02T00:00:00.000Z',
    stale: false,
  };
}

/** An asset row per catalogue entry, carrying the catalogue's own proxy label. */
function assetCards(): MarketIndexCard[] {
  return MARKET_ASSETS.map((asset) => ({
    symbol: asset.symbol,
    instrument: { symbol: asset.symbol, companyName: asset.name, logoUrl: asset.logoUrl },
    price: 100,
    currency: 'USD',
    change: 1,
    changePercent: 1,
    session: 'CLOSED',
    sessionLabel: 'ปิดตลาด',
    status: 'closed',
    asOf: '2026-09-01T20:00:00.000Z',
    tradingDate: '2026-09-01',
    extended: null,
    freshness: null,
    // A short intraday series, because a cell with no series draws no line at
    // all — which is a different case, asserted on its own below.
    sparkline: [99.2, 99.8, 100.4, 100.1, 100],
    name: asset.name,
    proxyLabel: asset.proxyLabel,
    subtitle: `${asset.symbol} · ${asset.proxyLabel}`,
  } as unknown as MarketIndexCard));
}

function renderStrip(
  overrides: Partial<Record<OvIndexKey, Partial<OvIndexReading>>> = {},
  assets: MarketIndexCard[] = [],
) {
  act(() => root.render(<MarketTodayStrip snapshot={snapshot(overrides)} assets={assets} />));
  return container;
}

function renderSnapshot(patch: Partial<OvMarketSnapshot>) {
  act(() => root.render(<MarketTodayStrip snapshot={{ ...snapshot(), ...patch }} assets={[]} />));
  return container;
}

function renderAssets(items = assetCards()) {
  act(() => root.render(<MarketTodayStrip snapshot={null} assets={items} />));
  return container;
}

describe('one strip, indices first', () => {
  it('puts the six readings and the assets in a single scrolling row', () => {
    const strip = renderStrip({}, assetCards()).querySelector('[data-testid="market-today-assets"]')!;
    expect(strip.className).toContain('home-strip');
    const ids = [...strip.children].map((cell) => cell.getAttribute('data-testid'));
    expect(ids.slice(0, MARKET_STATUS_INPUTS.length))
      .toEqual(MARKET_STATUS_INPUTS.map((input) => `market-today-${input.key}`));
    expect(ids.slice(MARKET_STATUS_INPUTS.length))
      .toEqual(MARKET_ASSETS.map((asset) => `market-asset-${asset.symbol}`));
  });

  it('prints short index names in full and never truncates a name', () => {
    const band = renderStrip({}, assetCards());
    expect(band.querySelector('[data-testid="market-today-SPX"]')!.textContent).toContain('S&P 500');
    expect(band.querySelector('[data-testid="market-today-NDX"]')!.textContent).toContain('Nasdaq 100');
    expect(band.querySelector('[data-testid="market-today-DJI"]')!.textContent).toContain('Dow');
    expect(band.querySelector('[data-testid="market-today-SPX"]')!.getAttribute('aria-label'))
      .toBe(MARKET_STATUS_INPUTS[0].labelTh);
    expect(band.innerHTML).not.toContain('truncate');
  });
});

describe('the direction and the money around it are one sentence', () => {
  it('replaces the two panels with one line', () => {
    const band = renderSnapshot({ status: 'up', regime: 'risk_on' });
    expect(band.querySelector('[data-testid="market-today-status"]')).toBeNull();
    expect(band.querySelector('[data-testid="market-today-regime"]')).toBeNull();
    const sentence = band.querySelector('[data-testid="market-today-sentence"]')!;
    expect(sentence.textContent).toBe('ตลาดหุ้นสหรัฐฯ ไปทางบวก ส่วนนักลงทุนกล้ารับความเสี่ยง');
    expect(sentence.getAttribute('data-status')).toBe('good');
  });

  it('says plainly when the direction cannot be read', () => {
    expect(marketTodaySentence({ status: null, regime: null })).toBe('ยังอ่านทิศทางตลาดหุ้นสหรัฐฯ ไม่ได้');
    expect(marketTodaySentence({ status: 'unclear', regime: 'neutral' }))
      .toBe('ทิศทางตลาดหุ้นสหรัฐฯ ยังไม่ชัด ส่วนนักลงทุนยังไม่เทไปทางใด');
    expect(marketTodaySentence({ status: 'down', regime: 'risk_off' }))
      .toBe('ตลาดหุ้นสหรัฐฯ ไปทางลบ ส่วนนักลงทุนหลบความเสี่ยง');
  });

  it('marks a mixed reading neutral rather than picking a side', () => {
    const sentence = renderSnapshot({ status: 'up', regime: 'risk_off' })
      .querySelector('[data-testid="market-today-sentence"]')!;
    expect(sentence.getAttribute('data-status')).toBe('neutral');
  });

  it('draws no sentence without a snapshot', () => {
    expect(renderAssets().querySelector('[data-testid="market-today-sentence"]')).toBeNull();
  });
});

describe('the six-instrument band admits a stand-in', () => {
  it('says nothing extra while every input quotes the thing its label names', () => {
    const band = renderStrip();
    for (const input of MARKET_STATUS_INPUTS) {
      expect(band.querySelector(`[data-testid="market-today-proxy-${input.key}"]`)).toBeNull();
    }
  });

  it('prints the qualifier in the cell the moment a reading carries one', () => {
    const band = renderStrip({ SPX: { proxyLabelTh: 'กองทุนอ้างอิง' } });
    expect(band.querySelector('[data-testid="market-today-SPX"]')!.textContent).toContain('กองทุนอ้างอิง');
  });

  it('does not invite a tap on the six instruments, which have no page yet', () => {
    const band = renderStrip();
    for (const input of MARKET_STATUS_INPUTS) {
      const cell = band.querySelector(`[data-testid="market-today-${input.key}"]`)!;
      expect(cell.tagName, input.key).toBe('DIV');
    }
  });
});

describe('the asset cells', () => {
  it('qualifies a fund and a futures contract, and leaves the asset itself bare', () => {
    const band = renderAssets();
    const textOf = (symbol: string) =>
      band.querySelector(`[data-testid="market-asset-${symbol}"]`)!.textContent ?? '';
    expect(textOf('REMX')).toContain('ETF อ้างอิง');
    expect(textOf('GC-F')).toContain('สัญญาล่วงหน้า');
    expect(band.querySelector('[data-testid="market-asset-proxy-BTC-USD"]')).toBeNull();
  });

  it('opens the instrument behind every asset cell', () => {
    const band = renderAssets();
    for (const asset of MARKET_ASSETS) {
      const cell = band.querySelector(`[data-testid="market-asset-${asset.symbol}"]`)!;
      expect(cell.tagName, asset.symbol).toBe('A');
      expect(cell.getAttribute('aria-label'), asset.symbol).toContain(asset.name);
    }
  });

  it('uses the short names Home asks for', () => {
    const band = renderAssets();
    const name = (symbol: string) => band.querySelector(`[data-testid="market-asset-${symbol}-name"]`)!.textContent;
    expect(name('SPY')).toBe('S&P 500');
    expect(name('QQQ')).toBe('Nasdaq 100');
    expect(name('DIA')).toBe('Dow');
    expect(name('GC-F')).toBe('ทองคำ');
  });

  it('is a flat card: no border, no shadow, no lift', () => {
    const cell = renderAssets().querySelector('[data-testid="market-asset-GC-F"]')!;
    expect(cell.className).toContain('home-card');
    expect(cell.className).not.toMatch(/\bborder\b|shadow-|scale-|surface-depth/);
  });

  it('navigates on Space as well as Enter', () => {
    const cell = renderAssets().querySelector('[data-testid="market-asset-BTC-USD"]') as HTMLElement;
    let clicked = false;
    cell.addEventListener('click', () => { clicked = true; });
    act(() => { cell.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(clicked).toBe(true);
  });

  it('colours the line up, down, or gray when the move is too small to call', () => {
    const strokeFor = (changePercent: number | null) => {
      const items = assetCards().map((item) => ({ ...item, changePercent }));
      return renderAssets(items)
        .querySelector('[data-testid="market-asset-spark-SPY"] polyline')!
        .getAttribute('stroke');
    };
    expect(strokeFor(1.2)).toBe('var(--positive)');
    expect(strokeFor(-1.2)).toBe('var(--negative)');
    expect(strokeFor(0.05)).toBe('var(--text-muted)');
    expect(strokeFor(null)).toBe('var(--text-muted)');
  });

  it('draws nothing at all rather than a flat rule when there is no series', () => {
    const items = assetCards().map((item) => ({ ...item, sparkline: [] }));
    expect(renderAssets(items).querySelector('[data-testid="market-asset-spark-SPY"]')).toBeNull();
  });
});
