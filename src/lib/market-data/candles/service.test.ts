import { describe, expect, it, vi } from 'vitest';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { MarketDataError } from '../errors';
import { FMP_CANDLE_CAPABILITIES, YAHOO_CANDLE_CAPABILITIES } from './capabilities';
import type { CandleRequest, NormalizedCandleResult, NormalizedMarketDataProvider, ProviderCapabilities } from './contracts';
import { CandleMarketDataService } from './service';

const start = Date.parse('2021-07-21T00:00:00.000Z') / 1_000;
function result(provider: string, input: CandleRequest & { sourceInterval: CandleRequest['interval'] }): NormalizedCandleResult {
  return {
    symbol: input.symbol, provider, attemptedProviders: [provider], requestedInterval: input.interval,
    actualInterval: input.sourceInterval, sourceInterval: input.sourceInterval, requestedRange: input.range,
    actualStart: start, actualEnd: start + 86_400, exchangeTimezone: 'America/New_York', currency: 'USD',
    dataStatus: 'end-of-day', delayedByMinutes: null, adjusted: Boolean(input.adjusted), aggregated: false,
    cacheStatus: 'miss', fallbackReason: null, warnings: [], candles: [
      { timestamp: start, open: 10, high: 12, low: 9, close: 11, adjustedClose: 11, volume: 100 },
      { timestamp: start + 86_400, open: 11, high: 13, low: 10, close: 12, adjustedClose: 12, volume: 200 },
    ],
  };
}

function provider(id: string, capabilities: ProviderCapabilities, implementation?: NormalizedMarketDataProvider['getCandles']): NormalizedMarketDataProvider {
  return { id, getCapabilities: () => capabilities, getCandles: implementation ?? (async (input) => result(id, input)) };
}

describe('candle provider service', () => {
  it('uses deterministic provider order and never mixes a successful series', async () => {
    const first = provider('first', YAHOO_CANDLE_CAPABILITIES);
    const secondCall = vi.fn(async (input) => result('second', input));
    const service = new CandleMarketDataService([first, provider('second', YAHOO_CANDLE_CAPABILITIES, secondCall)]);
    const response = await service.getCandles({ symbol: 'AAPL', interval: '1D', range: '5y', adjusted: true, session: 'regular' });
    expect(response.data.provider).toBe('first');
    expect(response.data.attemptedProviders).toEqual(['first']);
    expect(secondCall).not.toHaveBeenCalled();
  });

  it('falls back after entitlement failure and circuit-breaks that operation', async () => {
    const denied = vi.fn(async () => { throw new MarketDataError('forbidden', 'not entitled'); });
    const fallback = vi.fn(async (input) => result('fallback', input));
    const service = new CandleMarketDataService([
      provider('denied', YAHOO_CANDLE_CAPABILITIES, denied),
      provider('fallback', YAHOO_CANDLE_CAPABILITIES, fallback),
    ], new SharedRequestCache());
    const input = { symbol: 'AAPL', interval: '1D', range: '5y', adjusted: true, session: 'regular' } as const;
    expect((await service.getCandles(input)).data.fallbackReason).toContain('denied:entitlement-unavailable');
    await service.getCandles({ ...input, symbol: 'MSFT' });
    expect(denied).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  it('asks a provider that refused again after ten minutes, not never', async () => {
    let now = 1_000;
    const denied = vi.fn(async (input) => {
      if (denied.mock.calls.length === 1) throw new MarketDataError('forbidden', 'blocked');
      return result('denied', input);
    });
    const service = new CandleMarketDataService([provider('denied', YAHOO_CANDLE_CAPABILITIES, denied)], new SharedRequestCache(), () => now);
    const input = { symbol: 'AAPL', interval: '1D', range: '5y', adjusted: true, session: 'regular' } as const;
    await expect(service.getCandles(input)).rejects.toThrow();
    now += 9 * 60_000;
    // Another symbol each time: the request cache holds one symbol's failure by itself.
    await expect(service.getCandles({ ...input, symbol: 'MSFT' })).rejects.toThrow();
    expect(denied).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    expect((await service.getCandles({ ...input, symbol: 'NVDA' })).data.provider).toBe('denied');
  });

  it('respects Retry-After cooldown and then retries the provider', async () => {
    let now = 1_000;
    const limited = vi.fn(async (input) => {
      if (limited.mock.calls.length === 1) throw new MarketDataError('rate-limited', 'slow down', 10);
      return result('limited', input);
    });
    const fallback = vi.fn(async (input) => result('fallback', input));
    const service = new CandleMarketDataService([
      provider('limited', YAHOO_CANDLE_CAPABILITIES, limited), provider('fallback', YAHOO_CANDLE_CAPABILITIES, fallback),
    ], new SharedRequestCache(), () => now);
    const input = { symbol: 'AAPL', interval: '1D', range: '1y', adjusted: true, session: 'regular' } as const;
    expect((await service.getCandles(input)).data.provider).toBe('fallback');
    expect((await service.getCandles({ ...input, symbol: 'MSFT' })).data.provider).toBe('fallback');
    now += 11_000;
    expect((await service.getCandles({ ...input, symbol: 'NVDA' })).data.provider).toBe('limited');
    expect(limited).toHaveBeenCalledTimes(2);
  });

  it.each(['1D', 'Week', 'Month'] as const)('serves %s + 5Y with actual range metadata', async (interval) => {
    const service = new CandleMarketDataService([provider('yahoo', YAHOO_CANDLE_CAPABILITIES)]);
    const response = await service.getCandles({ symbol: 'AAPL', interval, range: '5y', adjusted: true, session: 'regular' });
    expect(response.data.requestedRange).toBe('5y');
    expect(response.data.actualStart).toBe(start);
    expect(response.data.actualEnd).not.toBeNull();
  });

  it.each(['Week', 'Month'] as const)('upgrades a short %s request to a real 5Y provider window', async (interval) => {
    const call = vi.fn(async (input) => result('yahoo', input));
    const now = Date.parse('2026-07-28T00:00:00.000Z');
    const service = new CandleMarketDataService(
      [provider('yahoo', YAHOO_CANDLE_CAPABILITIES, call)],
      new SharedRequestCache(),
      () => now,
    );
    const response = await service.getCandles({
      symbol: 'AAPL', interval, range: '6m', adjusted: true, session: 'regular',
    });
    const request = call.mock.calls[0][0];
    expect(request.range).toBe('5y');
    expect(request.period1).toBe(Date.parse('2021-07-28T00:00:00.000Z') / 1_000);
    expect(response.data.requestedRange).toBe('5y');
  });

  it('returns only real IPO history and drops a forming HTF bar without filling either gap', async () => {
    const ipo = Date.parse('2025-11-14T14:30:00.000Z') / 1_000;
    const call = vi.fn(async (input) => ({
      ...result('yahoo', input),
      candles: [
        { timestamp: ipo, open: 10, high: 12, low: 9, close: 11, adjustedClose: 11, volume: 100 },
        { timestamp: ipo + 7 * 86_400, open: 11, high: 13, low: 10, close: 12, adjustedClose: 12, volume: 200 },
        { timestamp: ipo + 14 * 86_400, open: 12, high: 14, low: 11, close: 13, adjustedClose: 13, volume: 50, partial: true },
      ],
    }));
    const service = new CandleMarketDataService([provider('yahoo', YAHOO_CANDLE_CAPABILITIES, call)]);
    const response = await service.getCandles({
      symbol: 'IPO', interval: 'Week', range: '5y', adjusted: true, session: 'regular',
    });
    expect(response.data.candles.map((bar) => bar.timestamp)).toEqual([ipo, ipo + 7 * 86_400]);
    expect(response.data.candles).toHaveLength(2);
    expect(response.data.actualStart).toBe(ipo);
  });

  it('drops a current native monthly row even when the provider omits its partial flag', async () => {
    const june = Date.parse('2026-06-01T04:00:00.000Z') / 1_000;
    const july = Date.parse('2026-07-01T04:00:00.000Z') / 1_000;
    const call = vi.fn(async (input) => ({
      ...result('yahoo', input),
      candles: [
        { timestamp: june, open: 10, high: 12, low: 9, close: 11, adjustedClose: 11, volume: 100 },
        { timestamp: july, open: 11, high: 13, low: 10, close: 12, adjustedClose: 12, volume: 200 },
      ],
    }));
    const service = new CandleMarketDataService(
      [provider('yahoo', YAHOO_CANDLE_CAPABILITIES, call)],
      new SharedRequestCache(),
      () => Date.parse('2026-07-27T19:22:00.000Z'),
    );
    const response = await service.getCandles({
      symbol: 'AAPL', interval: 'Month', range: '5y', adjusted: true, session: 'regular',
    });
    expect(response.data.candles.map((bar) => bar.timestamp)).toEqual([june]);
  });

  it('does not call any provider for unsupported daily-to-intraday substitution', async () => {
    const call = vi.fn(async (input) => result('daily-only', input));
    const dailyOnly: ProviderCapabilities = { ...FMP_CANDLE_CAPABILITIES, intervals: FMP_CANDLE_CAPABILITIES.intervals.filter((item) => item.interval === '1D') };
    const service = new CandleMarketDataService([provider('daily-only', dailyOnly, call)]);
    await expect(service.getCandles({ symbol: 'AAPL', interval: '1m', range: '1d', adjusted: false, session: 'regular' })).rejects.toMatchObject({ code: 'unsupported' });
    expect(call).not.toHaveBeenCalled();
  });

  it('reuses one rolling-range request key instead of refetching as period bounds advance', async () => {
    let now = Date.parse('2026-07-24T12:00:00.000Z');
    const call = vi.fn(async (input) => result('yahoo', input));
    const service = new CandleMarketDataService([
      provider('yahoo', YAHOO_CANDLE_CAPABILITIES, call),
    ], new SharedRequestCache(), () => now);
    const input = { symbol: 'AAPL', interval: '5m', range: '1m', adjusted: false, session: 'extended' } as const;

    await service.getCandles(input);
    now += 12_000;
    await service.getCandles(input);

    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe('1d = most recent trading session', () => {
  const friday = Date.parse('2026-07-24T14:00:00.000Z') / 1_000;
  function twoSessions(id: string): NormalizedMarketDataProvider {
    return provider(id, YAHOO_CANDLE_CAPABILITIES, async (input) => ({
      ...result(id, input),
      candles: [
        // Thursday and Friday minute bars, as a widened 1d window returns them.
        { timestamp: friday - 86_400, open: 10, high: 11, low: 9, close: 10, volume: 100 },
        { timestamp: friday - 86_400 + 60, open: 10, high: 11, low: 9, close: 10, volume: 100 },
        { timestamp: friday, open: 11, high: 12, low: 10, close: 11, volume: 200 },
        { timestamp: friday + 60, open: 11, high: 12, low: 10, close: 12, volume: 300 },
      ],
    }));
  }

  it('trims a rolling 1d request to the newest exchange-local session', async () => {
    const service = new CandleMarketDataService([twoSessions('yahoo')]);
    const { data } = await service.getCandles({ symbol: 'AAPL', interval: '1m', range: '1d' });
    expect(data.candles.map((candle) => candle.timestamp)).toEqual([friday, friday + 60]);
    expect(data.actualStart).toBe(friday);
    // The window is wider than the session it returns by design, so the result is
    // complete rather than "partially loaded".
    expect(data.warnings).not.toContain('Historical data loaded only partially; inspect actualStart and actualEnd');
  });

  it('never trims a caller-supplied period window', async () => {
    const service = new CandleMarketDataService([twoSessions('yahoo')]);
    const { data } = await service.getCandles({
      symbol: 'AAPL', interval: '1m', range: '1d',
      period1: friday - 5 * 86_400, period2: friday + 3_600,
    });
    expect(data.candles).toHaveLength(4);
  });

  it('never trims any other range', async () => {
    const service = new CandleMarketDataService([twoSessions('yahoo')]);
    const { data } = await service.getCandles({ symbol: 'AAPL', interval: '5m', range: '5d' });
    expect(data.candles).toHaveLength(4);
  });
});
