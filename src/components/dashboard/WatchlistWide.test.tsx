// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OverviewPrice } from '@/src/lib/overview/types';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { MiniLine, previousCloseOf } from './MiniLine';
import { WatchlistWide, splitWatchlist } from './WatchlistWide';

function stock(symbol: string, changePercent: number | null, extra: Partial<OverviewPrice> = {}): OverviewPrice {
  return {
    symbol,
    instrument: {
      symbol, companyName: `${symbol} Corp`, exchange: null, assetType: 'EQUITY', currency: 'USD', sector: null,
      industry: null, websiteDomain: null, logoUrl: null, metadataSource: 'test', updatedAt: null,
    },
    price: 100,
    currency: 'USD',
    change: changePercent,
    changePercent,
    session: 'CLOSED',
    sessionLabel: 'ตลาดปิด',
    status: 'closed',
    asOf: null,
    tradingDate: null,
    extended: null,
    freshness: null,
    sparkline: [99, 101, 100],
    ...extra,
  };
}

function render(node: React.ReactElement) {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(node);
  return root;
}
const symbols = (items: OverviewPrice[]) => items.map((item) => item.symbol);

describe('splitWatchlist', () => {
  it('leads with the two largest absolute moves and keeps the order of the rest', () => {
    const { lead, rest } = splitWatchlist([stock('A', 1), stock('B', -8), stock('C', 0.2), stock('D', 5), stock('E', -2)]);
    expect(symbols(lead)).toEqual(['B', 'D']);
    expect(symbols(rest)).toEqual(['A', 'C', 'E']);
  });

  it('has no lead below four stocks, or without two percentages to rank', () => {
    expect(splitWatchlist([stock('A', 1), stock('B', -8), stock('C', 3)]).lead).toEqual([]);
    const unknown = [stock('A', 1), stock('B', null), stock('C', null), stock('D', null)];
    expect(splitWatchlist(unknown)).toEqual({ lead: [], rest: unknown });
  });
});

describe('WatchlistWide', () => {
  it('shows every stock once, linked to its page, with a dash for no after-hours price', () => {
    const root = render(<WatchlistWide items={[stock('A', 1), stock('B', -8), stock('C', 2), stock('D', 5)]} />);
    expect([...root.querySelectorAll('a')].map((link) => link.getAttribute('href')))
      .toEqual(['B', 'D', 'A', 'C'].map((symbol) => expect.stringContaining(symbol)));
    expect(root.querySelector('[data-testid="watchlist-wide-extended-A"]')?.textContent).toBe('หลังปิด –');
    expect(root.querySelector('[data-testid="watchlist-lead-B"]')?.textContent).toContain('หลังปิด –');
  });

  it('names the column for the pre-market price it holds', () => {
    const extended = { label: 'ก่อนตลาดเปิด', price: 101, change: 1, changePercent: 1, asOf: '2026-08-06T12:00:00.000Z' } as const;
    const root = render(<WatchlistWide items={[stock('A', 1, { extended }), stock('B', 1)]} />);
    expect(root.querySelector('[aria-hidden="true"]')?.textContent).toContain('ก่อนเปิด');
  });
});

describe('MiniLine', () => {
  it('keeps the previous close inside the scale even when the line never reaches it', () => {
    const root = render(<MiniLine values={[110, 112, 111]} previousClose={100} changePercent={11} />);
    const y = Number(root.querySelector('line')?.getAttribute('y1'));
    expect(y).toBeGreaterThan(90);
    expect(y).toBeLessThanOrEqual(100);
    expect(root.querySelector('polygon')?.getAttribute('points')).toMatch(new RegExp(`^0,${y} .* 100,${y}$`));
    expect(root.querySelector('polyline')?.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  });

  it('draws no dashed line and no wash without a previous close', () => {
    expect(previousCloseOf(stock('A', null))).toBeNull();
    const root = render(<MiniLine values={[1, 2]} previousClose={null} changePercent={null} />);
    expect(root.querySelector('line, polygon')).toBeNull();
    expect(root.querySelector('polyline')).not.toBeNull();
  });
});
