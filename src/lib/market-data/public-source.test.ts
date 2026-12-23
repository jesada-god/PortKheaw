import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hideDataSources, hideSourceNames } from './public-source';

const SUPPLIERS = /yahoo|polygon\.io|polygon'|finnhub|alpaca|alpha[ -]?vantage|financial[ -]modeling|frankfurter|stooq/i;

describe('hideSourceNames', () => {
  it.each([
    ['yahoo-finance-chart', 'market-data'],
    ['yahoo-chart-meta.regularMarketPrice', 'market-data.regularMarketPrice'],
    ['polygon->yahoo-finance-chart', 'market-data'],
    ['financial-modeling-prep+alpha-vantage', 'market-data'],
    ['Yahoo Finance Chart · snapshot', 'market-data · snapshot'],
    ['alpaca:iex', 'market-data'],
    ['alpaca-multi-snapshot', 'market-data'],
    ['supabase-cache', 'market-data'],
    ['Polygon request failed', 'market-data request failed'],
    ['sec-companyfacts', 'market-data'],
    ['aggregate-fallback', 'aggregate-fallback'],
  ])('%s', (input, expected) => {
    expect(hideSourceNames(input)).toBe(expected);
  });
});

describe('hideDataSources', () => {
  it('reaches nested fields and never edits the cached input', () => {
    const cached = { provider: 'polygon', rows: [{ priceSource: 'polygon.quote', price: 10 }] };
    expect(hideDataSources(cached)).toEqual({
      provider: 'market-data', rows: [{ priceSource: 'market-data.quote', price: 10 }],
    });
    expect(cached.provider).toBe('polygon');
    expect(cached.rows[0]!.priceSource).toBe('polygon.quote');
  });

  it('leaves company text, tickers and the reader\'s own names alone', () => {
    const value = {
      symbol: 'FMP', companyName: 'Yahoo Inc', name: 'พอร์ต Alpaca', note: 'ซื้อผ่าน Alpaca',
      description: 'Owns Yahoo.', website: 'https://www.yahoo.com',
    };
    expect(hideDataSources(value)).toEqual(value);
  });

  it('keeps our stored logos and drops one hosted by a supplier', () => {
    const ours = 'https://ref.supabase.co/storage/v1/object/public/logos/AAPL.png';
    expect(hideDataSources({ logoUrl: ours }).logoUrl).toBe(ours);
    expect(hideDataSources({ logoUrl: '/api/instruments/logo/AAPL' }).logoUrl).toBe('/api/instruments/logo/AAPL');
    expect(hideDataSources({ logoUrl: 'https://images.financialmodelingprep.com/symbol/AAPL.png' }).logoUrl).toBeNull();
  });

  it('withholds the options feed tier and passes other values through', () => {
    const at = new Date(0);
    expect(hideDataSources({ marketDataFeed: 'indicative', at, n: 0, ok: false, none: null }))
      .toEqual({ marketDataFeed: null, at, n: 0, ok: false, none: null });
  });
});

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|fixture)\./.test(name) ? [path] : [];
  });
}

describe('components', () => {
  it('name no market-data supplier outside comments', () => {
    const offenders = sources('src/components').filter((path) => {
      const code = readFileSync(path, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '');
      return SUPPLIERS.test(code);
    });
    expect(offenders).toEqual([]);
  });
});
