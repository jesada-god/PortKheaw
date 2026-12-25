import { describe, expect, it, vi } from 'vitest';
import { ProviderHttpClient } from '../../provider-http';
import { YahooCandleProvider } from './candles';

vi.mock('server-only', () => ({}));

/**
 * 23 DECEMBER 2026, AS YAHOO REALLY ANSWERED IT.
 *
 * The daily row for the 22nd was null for every US listing. The old code read
 * the 21st instead and told readers NVIDIA was down on a day it was up 3%.
 */
const NOW = '2026-12-23T19:35:00.000Z';
const sec = (iso: string) => Date.parse(iso) / 1_000;

function payload(meta: Record<string, unknown>, rows: Array<[string, number | null]>) {
  const closes = rows.map(([, close]) => close);
  return {
    chart: {
      result: [{
        meta: {
          currency: 'USD', exchangeTimezoneName: 'America/New_York',
          regularMarketTime: sec('2026-12-23T19:35:00Z'), ...meta,
        },
        timestamp: rows.map(([iso]) => sec(iso)),
        indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 1) }] },
      }],
      error: null,
    },
  };
}

function provider(answer: (symbol: string, interval: string) => unknown) {
  const calls: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    const symbol = decodeURIComponent(url.pathname.split('/').at(-1)!);
    const interval = url.searchParams.get('interval')!;
    calls.push(`${symbol}:${interval}`);
    const body = answer(symbol, interval);
    return new Response(JSON.stringify(body ?? {}), {
      status: body ? 200 : 404, headers: { 'Content-Type': 'application/json' },
    });
  });
  return {
    calls,
    yahoo: new YahooCandleProvider(
      new ProviderHttpClient({ fetcher, logger: () => undefined, sleep: async () => undefined }),
      () => new Date(NOW),
    ),
  };
}

const HOLED = (dec21: number, price: number): Array<[string, number | null]> => [
  ['2026-12-18T14:30:00Z', dec21], ['2026-12-21T14:30:00Z', dec21],
  ['2026-12-22T14:30:00Z', null], ['2026-12-23T14:30:00Z', price],
];

describe('the missing close of 22 December 2026', () => {
  it.each([
    ['NVDA', 139, 141.44, 134.93, 3.02],
    ['^NDX', 27771.4, 27897.92, 27528.256, 0.88],
    ['IWM', 266.46, 267.59, 265.58, 0.33],
  ])('%s is measured against the 22nd, not the 21st', async (symbol, price, dec21, dec22, percent) => {
    const { yahoo, calls } = provider((_, interval) => interval === '1d'
      ? payload({ symbol, regularMarketPrice: price }, HOLED(dec21, price))
      : payload({ symbol, regularMarketPrice: price, previousClose: dec22 }, [['2026-12-22T20:55:00Z', dec22]]));
    const { data } = await yahoo.getQuote(symbol, '2026-12-23');
    expect(data.previousClose).toBe(dec22);
    expect(data.changePercent).toBeCloseTo(percent, 1);
    // The second opinion is remembered: a refresh costs one request, not two.
    await yahoo.getQuote(symbol, '2026-12-23');
    expect(calls).toEqual([`${symbol}:1d`, `${symbol}:5m`, `${symbol}:1d`]);
  });

  it('shows no percentage when nothing can supply the close', async () => {
    const { yahoo } = provider((_, interval) => interval === '1d'
      ? payload({ symbol: 'NVDA', regularMarketPrice: 139, chartPreviousClose: 120 }, HOLED(141.44, 139))
      : null);
    const { data } = await yahoo.getQuote('NVDA', '2026-12-23');
    expect(data).toMatchObject({ price: 139, previousClose: null, change: null, changePercent: null });
  });

  it('asks nothing extra when the daily row is there', async () => {
    const { yahoo, calls } = provider(() => payload({ symbol: 'NVDA', regularMarketPrice: 139 }, [
      ['2026-12-22T14:30:00Z', 134.93], ['2026-12-23T14:30:00Z', 139],
    ]));
    expect((await yahoo.getQuote('NVDA', '2026-12-23')).data.previousClose).toBe(134.93);
    expect(calls).toEqual(['NVDA:1d']);
  });
});

describe('silver, on the day its history changed contract', () => {
  const answer = (contractClose: number | null) => (symbol: string, interval: string) => {
    if (symbol === 'SIH27.CMX') {
      return contractClose === null ? null
        : payload({ symbol, regularMarketPrice: 41.84 }, [['2026-12-22T05:00:00Z', contractClose]]);
    }
    return interval === '1d'
      ? payload({ symbol, shortName: 'Silver Mar 27', regularMarketPrice: 41.84 }, [
        ['2026-12-22T05:00:00Z', 40.977], ['2026-12-23T05:00:00Z', 41.84],
      ])
      : payload({ symbol, regularMarketPrice: 41.84, previousClose: 41.345 }, [['2026-12-22T21:55:00Z', 41.3]]);
  };

  it('uses the close the active contract itself confirms', async () => {
    const { yahoo } = provider(answer(41.345));
    const { data } = await yahoo.getQuote('SI-F');
    expect(data.previousClose).toBe(41.345);
    expect(data.changePercent).toBeCloseTo(1.2, 1);
  });

  it('withholds the percentage when the contract cannot settle it', async () => {
    for (const close of [null, 40.977]) {
      const { yahoo } = provider(answer(close));
      expect((await yahoo.getQuote('SI-F')).data.changePercent).toBeNull();
    }
  });
});

describe('Christmas 2026, when the previous close came back as the price itself', () => {
  const time = { regularMarketTime: sec('2026-12-24T18:44:59Z') };
  const answer = (contractAnswers: boolean) => (symbol: string, interval: string) => {
    if (symbol === 'SIH27.CMX') {
      return contractAnswers ? payload({ symbol, regularMarketPrice: 42.753, ...time }, [
        ['2026-12-23T05:00:00Z', 41.807], ['2026-12-24T14:30:00Z', 42.753],
      ]) : null;
    }
    return payload({
      symbol, shortName: 'Silver Mar 27', regularMarketPrice: 42.753, ...time,
      ...(interval === '5m' ? { previousClose: 42.753 } : {}),
    }, [['2026-12-23T05:00:00Z', 41.461], ['2026-12-24T14:30:00Z', 42.424]]);
  };

  it('measures silver against its contract on the 23rd, not against itself', async () => {
    const { data } = await provider(answer(true)).yahoo.getQuote('SI-F');
    expect(data.previousClose).toBe(41.807);
    expect(data.changePercent).toBeCloseTo(2.26, 2);
  });

  it('shows no percentage, rather than 0.00%, when the contract cannot be read', async () => {
    expect((await provider(answer(false)).yahoo.getQuote('SI-F')).data.changePercent).toBeNull();
  });
});
