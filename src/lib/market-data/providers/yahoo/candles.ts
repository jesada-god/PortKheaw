import 'server-only';
import { z, ZodError } from 'zod';
import { MarketDataError } from '../../errors';
import { ProviderHttpClient } from '../../provider-http';
import { YAHOO_CANDLE_CAPABILITIES } from '../../candles/capabilities';
import { applyAdjustment, normalizeCandles, validatedCandle } from '../../candles/normalize';
import { candleRangeBounds } from '../../candles/range';
import { classifyUsEquitySession, US_EQUITY_TIMEZONE, zonedParts } from '../../session';
import { toProviderSymbol } from '../../commodities';
import {
  activeContractSymbol,
  closeCalendarFor,
  dailyPreviousClose,
  expectedPreviousDate,
  isOwnClose,
  lastRegularBarClose,
  resolvePreviousClose,
  closesAgree,
  OFFICIAL_CLOSE_TOLERANCE,
  type DatedClose,
} from '../../previous-close';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { captureServerError } from '@/src/lib/monitoring/report';
import { selectExtendedHoursQuote, type ExtendedHoursQuoteData } from '../../extended-hours';
import type { ProviderResult, Quote } from '../../types';
import type { MarketChart } from '@/src/lib/market-overview/board-build';
import type { CandleInterval, CandleRequest, NormalizedCandleResult, NormalizedMarketDataProvider } from '../../candles/contracts';

const BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
const MAX_CANDLES = 20_000;
const INTERVALS: Partial<Record<CandleInterval, string>> = {
  '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m',
  '1D': '1d', Week: '1wk', Month: '1mo',
};

const chartSchema = z.object({
  chart: z.object({
    result: z.array(z.object({
      meta: z.object({
        symbol: z.string().optional(),
        shortName: z.string().nullable().optional(),
        currency: z.string().nullable().optional(),
        priceHint: z.number().int().min(0).max(8).optional(),
        exchangeTimezoneName: z.string().optional(),
        exchangeDataDelayedBy: z.number().int().nonnegative().optional(),
        marketState: z.string().optional(),
        regularMarketPrice: z.number().finite().positive().optional(),
        regularMarketTime: z.number().int().positive().optional(),
        regularMarketOpen: z.number().finite().positive().optional(),
        /*
         * ZERO IS A REAL ANSWER HERE, AND REJECTING IT THREW AWAY THE PAYLOAD.
         *
         * An index with no intraday feed on this endpoint reports its day high
         * and low as `0` rather than omitting them. `^TNX` — the ten-year yield,
         * a Cboe INDEX — does exactly that, and because both fields were
         * `.positive()` the whole response failed validation and the ten-year
         * came back unreadable everywhere it is quoted: the Market Status card's
         * regime subtitle (which requires it) and the overview's six-instrument
         * band. The price was in that payload the entire time, correct and
         * plausible; two fields NEITHER CARD READS were what discarded it.
         *
         * `regularMarketPrice` stays `.positive()` — a zero there is a broken
         * quote and must still be refused. These two do not need the same guard,
         * because everything downstream reads them through `positiveNumber`,
         * which maps `0` to null: the instrument genuinely has no day high or
         * low, and null is how the product already says so.
         */
        regularMarketDayHigh: z.number().finite().nonnegative().optional(),
        regularMarketDayLow: z.number().finite().nonnegative().optional(),
        regularMarketVolume: z.number().finite().nonnegative().optional(),
        fiftyTwoWeekHigh: z.number().finite().nonnegative().optional(),
        fiftyTwoWeekLow: z.number().finite().nonnegative().optional(),
        previousClose: z.number().finite().positive().optional(),
        chartPreviousClose: z.number().finite().positive().optional(),
        // Provider-declared session boundaries. These are what make an
        // extended-hours selection bounded rather than guessed — see
        // `selectExtendedHoursQuote`.
        currentTradingPeriod: z.object({
          pre: z.object({ start: z.number().int(), end: z.number().int() }).passthrough().optional(),
          regular: z.object({ start: z.number().int(), end: z.number().int() }).passthrough().optional(),
          post: z.object({ start: z.number().int(), end: z.number().int() }).passthrough().optional(),
        }).passthrough().optional(),
      }).passthrough(),
      // A window that contains no trading (a weekend, a holiday, or before the
      // open) comes back as HTTP 200 with `chart.error: null`, a full `meta`, an
      // EMPTY `indicators.quote[0]` and **no `timestamp` key at all**. That is a
      // truthful "nothing traded here", not a malformed payload: requiring the
      // key turned every such window into `invalid-provider-response` (HTTP 502)
      // instead of the honest no-data state. Default them so the empty case
      // parses and falls through to the `insufficient-data` check below.
      timestamp: z.array(z.number().int()).default([]),
      // Read leniently: a malformed event must not cost the reader the candles.
      events: z.object({ splits: z.record(z.string(), z.unknown()).optional() }).passthrough().optional().catch(undefined),
      indicators: z.object({
        quote: z.array(z.object({
          open: z.array(z.unknown()).optional(),
          high: z.array(z.unknown()).optional(),
          low: z.array(z.unknown()).optional(),
          close: z.array(z.unknown()).optional(),
          volume: z.array(z.unknown()).optional(),
        }).passthrough()).default([{}]),
        adjclose: z.array(z.object({ adjclose: z.array(z.unknown()).optional() }).passthrough()).optional(),
      }).passthrough(),
    }).passthrough()).nullable(),
    error: z.object({ code: z.string().nullable(), description: z.string().nullable() }).nullable(),
  }),
});

function intervalSeconds(interval: CandleInterval): number {
  if (interval === '1m') return 60;
  if (interval === '5m') return 300;
  if (interval === '15m') return 900;
  if (interval === '30m') return 1_800;
  if (interval === '1h') return 3_600;
  return 86_400;
}

function marketSession(value: string | undefined): Quote['session'] {
  switch (value?.trim().toUpperCase()) {
    case 'PRE':
    case 'PREPRE':
      return 'pre-market';
    case 'REGULAR':
      return 'regular';
    case 'POST':
    case 'POSTPOST':
      return 'after-hours';
    case 'CLOSED':
      return 'closed';
    default:
      return 'unknown';
  }
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function quoteDate(timestamp: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp * 1_000));
}

type ChartResult = NonNullable<z.infer<typeof chartSchema>['chart']['result']>[number];

/** Every row the provider sent, INCLUDING the ones with no close: a hole is evidence. */
function datedCloses(result: ChartResult): DatedClose[] {
  const timeZone = result.meta.exchangeTimezoneName ?? 'UTC';
  const closes = result.indicators.quote[0]?.close ?? [];
  return result.timestamp.map((time, index) => ({
    date: quoteDate(time, timeZone),
    close: positiveNumber(closes[index]),
  }));
}

function nextWeekday(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  do next.setUTCDate(next.getUTCDate() + 1); while ([0, 6].includes(next.getUTCDay()));
  return next.toISOString().slice(0, 10);
}

interface SettledClose {
  value: number | null;
  source: string | null;
}

const CLOSE_SOURCE_LABELS = {
  'daily-close': 'yahoo-chart.previous-completed-daily-candle',
  'provider-previous-close': 'yahoo-chart-meta.previousClose',
  'last-regular-bar': 'yahoo-chart.last-regular-bar',
} as const;

export interface YahooQuoteResult extends ProviderResult<Quote> {
  diagnostics: {
    providerStatus: number;
    failureKind: 'upstream-entitlement-fallback';
    previousCloseSource: string | null;
  };
}

function exchangePeriodKey(timestamp: number, timeZone: string, interval: '1D' | 'Week' | 'Month'): string {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp * 1_000));
  if (interval === '1D') return date;
  if (interval === 'Month') return date.slice(0, 7);
  const parsed = new Date(`${date}T12:00:00.000Z`);
  const day = parsed.getUTCDay() || 7;
  parsed.setUTCDate(parsed.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(parsed.getUTCFullYear(), 0, 1));
  return `${parsed.getUTCFullYear()}-${Math.ceil((((parsed.valueOf() - yearStart.valueOf()) / 86_400_000) + 1) / 7)}`;
}

const splitSchema = z.object({
  date: z.number().int().positive(), numerator: z.number().positive(), denominator: z.number().positive(),
});

function readSplits(events: { splits?: Record<string, unknown> } | undefined) {
  return Object.values(events?.splits ?? {}).flatMap((value) => {
    const split = splitSchema.safeParse(value);
    return split.success ? [{ timestamp: split.data.date, ratio: split.data.numerator / split.data.denominator }] : [];
  }).sort((left, right) => left.timestamp - right.timestamp);
}

export class YahooCandleProvider implements NormalizedMarketDataProvider {
  readonly id = 'yahoo-finance-chart';
  /** Second opinions on a previous close. It cannot change once the day is over. */
  private readonly closeEvidence = new SharedRequestCache();

  constructor(
    private readonly http = new ProviderHttpClient(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  getCapabilities() { return YAHOO_CANDLE_CAPABILITIES; }

  private async chart(
    operation: string,
    symbol: string,
    requested: string,
    params: Record<string, string>,
    unknownSymbolIs404 = false,
  ): Promise<ChartResult | null> {
    const url = new URL(`${BASE_URL}/${encodeURIComponent(requested)}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const payload = await this.http.json({
      provider: this.id,
      operation,
      route: '/api/market/quote/[symbol]',
      symbol,
      url,
      init: { cache: 'no-store' },
      timeoutMs: 8_000,
      maxAttempts: 1,
      unknownSymbolIs404,
    });
    const parsed = chartSchema.parse(payload);
    const result = parsed.chart.result?.[0];
    if (!result || parsed.chart.error) return null;
    const canonical = result.meta.symbol?.trim().toUpperCase();
    return canonical && canonical !== requested.trim().toUpperCase() ? null : result;
  }

  /**
   * One chart, as sent: the current price, the day and year ranges and every
   * row, holes included. The market board does its own reading of these; see
   * `src/lib/market-overview/board-build.ts`.
   */
  async getMarketChart(
    providerSymbol: string,
    params: { interval: '5m' | '60m' | '1d'; range: string },
  ): Promise<MarketChart> {
    const result = await this.chart(`board-${params.interval}`, providerSymbol, providerSymbol, {
      ...params, includePrePost: 'false',
    }, true);
    if (!result) throw new MarketDataError('not-found', `No Yahoo chart was returned for ${providerSymbol}`);
    const { meta } = result;
    const { close: closes = [], high: highs = [], low: lows = [] } = result.indicators.quote[0] ?? {};
    return {
      price: positiveNumber(meta.regularMarketPrice),
      time: meta.regularMarketTime ?? null,
      previousClose: positiveNumber(meta.previousClose),
      shortName: meta.shortName ?? null,
      timeZone: meta.exchangeTimezoneName ?? 'UTC',
      dayHigh: positiveNumber(meta.regularMarketDayHigh),
      dayLow: positiveNumber(meta.regularMarketDayLow),
      yearHigh: positiveNumber(meta.fiftyTwoWeekHigh),
      yearLow: positiveNumber(meta.fiftyTwoWeekLow),
      regular: meta.currentTradingPeriod?.regular ?? null,
      rows: result.timestamp.map((time, index) => ({
        time, close: positiveNumber(closes[index]),
        high: positiveNumber(highs[index]), low: positiveNumber(lows[index]),
      })),
    };
  }

  /**
   * The previous close, or null when it cannot be established.
   *
   * The daily rows of the quote payload answer almost every time and cost
   * nothing. Only two cases ask again: the row for the expected date is missing,
   * or the instrument is a future, whose daily history can belong to a
   * different delivery month than its live price. See `previous-close.ts`.
   */
  private async settlePreviousClose(input: {
    symbol: string;
    requested: string;
    result: ChartResult;
    priceDate: string;
    comparisonDate: string;
  }): Promise<SettledClose> {
    const { symbol, requested, result, priceDate, comparisonDate } = input;
    const calendar = closeCalendarFor(requested, result.meta.exchangeTimezoneName);
    const rows = datedCloses(result);
    const expectedDate = expectedPreviousDate(calendar, comparisonDate);
    const daily = dailyPreviousClose(rows, comparisonDate, calendar);
    const isFuture = requested.endsWith('=F');
    const ownDirect = comparisonDate === priceDate ? positiveNumber(result.meta.previousClose) : null;

    let direct = ownDirect;
    let lastBar: number | null = null;
    if ((!daily || isFuture) && ownDirect === null) {
      try {
        const evidence = await this.closeEvidence.resolve(
          `${requested}:${comparisonDate}`,
          () => this.loadCloseEvidence(symbol, requested, comparisonDate, expectedDate),
          // A future's session rolls over in the evening, inside one calendar date.
          { freshMs: isFuture ? 10 * 60_000 : 6 * 60 * 60_000, staleMs: 60 * 60_000, errorMs: 60_000 },
        );
        ({ direct, lastBar } = evidence.value);
      } catch {
        // No second opinion. Whatever the daily rows proved still stands.
      }
    }

    const settled = resolvePreviousClose({ expectedDate, daily: daily?.close ?? null, direct, lastBar });
    // A future with only its own close to go on is not settled: see `isOwnClose`.
    const ownClose = isFuture && isOwnClose(direct, positiveNumber(result.meta.regularMarketPrice));
    if (settled.status === 'ok' && !(ownClose && !daily)) {
      return { value: settled.value, source: CLOSE_SOURCE_LABELS[settled.source] };
    }

    if (isFuture && direct !== null) {
      const contractClose = await this.contractClose({
        symbol, contract: activeContractSymbol(requested, result.meta.shortName),
        direct, ownClose, priceDate, expectedDate, priceTime: result.meta.regularMarketTime ?? null,
      });
      if (contractClose !== null) return { value: contractClose, source: 'yahoo-chart.active-contract-close' };
    }
    if (settled.status === 'conflict') {
      captureServerError({
        scope: 'market-data.previous-close',
        level: 'warning',
        message: 'Previous close sources disagree; percentage withheld',
        context: { symbol, comparisonDate, daily: daily?.close ?? null, direct, lastBar },
      });
    }
    return { value: null, source: null };
  }

  private async loadCloseEvidence(
    symbol: string,
    requested: string,
    comparisonDate: string,
    expectedDate: string | null,
  ): Promise<{ direct: number | null; lastBar: number | null }> {
    const nowSeconds = Math.floor(this.now().valueOf() / 1_000);
    const result = await this.chart('previous-close-evidence', symbol, requested, {
      interval: '5m',
      // Reaches back over the longest holiday weekend to the last session.
      period1: String(nowSeconds - 6 * 86_400),
      period2: String(nowSeconds),
      includePrePost: 'false',
    });
    const timeZone = result?.meta.exchangeTimezoneName ?? 'UTC';
    const time = result?.meta.regularMarketTime;
    // Yahoo's figure is "the close before ITS price", so it only answers this
    // question when that price is from the day being compared.
    const reported = result && time && quoteDate(time, timeZone) === comparisonDate
      ? positiveNumber(result.meta.previousClose) : null;
    // A future keeps the figure: its contract's own history decides what it is.
    const direct = !requested.endsWith('=F')
      && isOwnClose(reported, positiveNumber(result?.meta.regularMarketPrice)) ? null : reported;
    const closes = result?.indicators.quote[0]?.close ?? [];
    const lastBar = result && expectedDate && closeCalendarFor(requested, timeZone) === 'us-equity'
      ? lastRegularBarClose(result.timestamp.flatMap((timestamp, index) => {
        const close = positiveNumber(closes[index]);
        return close === null ? [] : [{ timestamp, close }];
      }), expectedDate)
      : null;
    if (direct === null && lastBar === null) {
      throw new MarketDataError('insufficient-data', `No previous close evidence for ${symbol}`);
    }
    return { direct, lastBar };
  }

  /**
   * The previous close according to the delivery contract being priced: `direct`
   * when the contract really closed there, or the contract's own dated close when
   * `direct` is only the current price again. Null when neither holds.
   */
  private async contractClose(input: {
    symbol: string;
    contract: string | null;
    direct: number;
    ownClose: boolean;
    priceDate: string;
    expectedDate: string | null;
    priceTime: number | null;
  }): Promise<number | null> {
    const { symbol, contract, direct, ownClose, priceDate, expectedDate, priceTime } = input;
    if (!contract || !expectedDate) return null;
    try {
      const closes = await this.closeEvidence.resolve(
        `contract:${contract}:${priceDate}`,
        async () => {
          const result = await this.chart('contract-close', symbol, contract, { interval: '1d', range: '1mo' });
          if (!result) throw new MarketDataError('insufficient-data', `No contract history for ${symbol}`);
          return datedCloses(result);
        },
        { freshMs: 10 * 60_000, staleMs: 60 * 60_000, errorMs: 60_000 },
      );
      // From 18:00 New York the session already belongs to the next trade date,
      // so the close it is measured against is today's.
      // Before 18:00 today's row is the price itself, and would confirm anything.
      const evening = priceTime !== null
        && zonedParts(new Date(priceTime * 1_000), US_EQUITY_TIMEZONE).hour >= 18;
      const dates = nextWeekday(expectedDate) === priceDate && (evening || !ownClose)
        ? [expectedDate, priceDate] : [expectedDate];
      if (closes.value.some((row) => dates.includes(row.date) && row.close !== null
        && closesAgree(direct, row.close, OFFICIAL_CLOSE_TOLERANCE))) return direct;
      return ownClose && !evening
        ? closes.value.find((row) => row.date === expectedDate)?.close ?? null : null;
    } catch {
      return null;
    }
  }

  /**
   * Server-side regular-session quote fallback built from the same validated
   * Yahoo Chart JSON pipeline as candles. The main price is always
   * `regularMarketPrice` (including PRE/POST), so an extended quote can never
   * replace the regular-session header row.
   */
  async getQuote(
    symbol: string,
    comparisonForTradingDay?: string,
  ): Promise<YahooQuoteResult> {
    const bounds = candleRangeBounds('1m', this.now());
    /*
     * The provider's spelling, which differs from the app's for a futures
     * contract only (`GC-F` here is `GC=F` there — see `commodities.ts`). Every
     * other symbol passes through unchanged, and what this method RETURNS is
     * always the app's symbol, so nothing downstream sees the provider's.
     */
    const requested = toProviderSymbol(symbol);
    const url = new URL(`${BASE_URL}/${encodeURIComponent(requested)}`);
    url.searchParams.set('interval', '1d');
    url.searchParams.set('period1', String(bounds.period1));
    url.searchParams.set('period2', String(bounds.period2));
    url.searchParams.set('includePrePost', 'false');
    url.searchParams.set('events', 'div,splits');
    const payload = await this.http.json({
      provider: this.id,
      operation: 'quote-fallback',
      route: '/api/market/quote/[symbol]',
      symbol,
      url,
      init: { cache: 'no-store' },
      timeoutMs: 10_000,
      maxAttempts: 2,
    });
    try {
      const parsed = chartSchema.parse(payload);
      const result = parsed.chart.result?.[0];
      if (!result || parsed.chart.error) {
        throw new MarketDataError('not-found', `No Yahoo quote was returned for ${symbol}`);
      }
      const canonical = result.meta.symbol?.trim().toUpperCase();
      // Compared against what was ASKED FOR, so the guard still catches a
      // provider answering about a different instrument.
      if (canonical && canonical !== requested.trim().toUpperCase()) {
        throw new MarketDataError('invalid-provider-response', 'Yahoo quote symbol did not match the request');
      }
      const price = positiveNumber(result.meta.regularMarketPrice);
      const timestamp = result.meta.regularMarketTime;
      if (!price || !timestamp) {
        throw new MarketDataError('insufficient-data', 'Yahoo quote did not include a regular market price and timestamp');
      }

      const normalizedRows = normalizeCandles(result.timestamp.map((time, index) => {
        const quote = result.indicators.quote[0];
        return validatedCandle({
          timestamp: time,
          open: quote.open?.[index],
          high: quote.high?.[index],
          low: quote.low?.[index],
          close: quote.close?.[index],
          volume: quote.volume?.[index],
          session: 'regular',
        });
      })).candles;
      const quoteTimeZone = result.meta.exchangeTimezoneName ?? 'UTC';
      const priceDate = quoteDate(timestamp, quoteTimeZone);
      const comparisonDate = comparisonForTradingDay ?? priceDate;
      /*
       * THE session open.
       *
       * Yahoo's chart `meta` carries `regularMarketDayHigh`, `regularMarketDayLow`
       * and `regularMarketVolume` but has NO `regularMarketOpen` — that field only
       * exists on the separate `/v7/finance/quote` endpoint this provider
       * deliberately does not call. Reading it from `meta` therefore resolved to
       * `undefined` for every symbol served by this fallback, which is what left
       * "Open" unavailable on Stock Detail while High/Low/Prev Close were fine.
       *
       * The open is nevertheless present in the very same validated payload: it is
       * the `open` of the daily candle belonging to the price's own trading date.
       * That is the canonical session open, not a value derived from the current
       * price — when no daily row matches the price's date, `open` stays null.
       */
      const priceDayRow = normalizedRows.find((row) =>
        quoteDate(row.timestamp, quoteTimeZone) === priceDate);
      // Never `chartPreviousClose`: on this request it is the close before the
      // whole one-month window, which is not yesterday's.
      const { value: previousRegularClose, source: previousCloseSource } = await this.settlePreviousClose({
        symbol, requested, result, priceDate, comparisonDate,
      });
      const change = previousRegularClose === null ? null : price - previousRegularClose;
      const changePercent = previousRegularClose === null
        ? null
        : (change! / previousRegularClose) * 100;
      const delayedByMinutes = result.meta.exchangeDataDelayedBy ?? null;
      const session = marketSession(result.meta.marketState);
      const status = session === 'closed'
        ? 'end-of-day' as const
        : delayedByMinutes === 0 ? 'delayed' as const : 'delayed' as const;
      const quote: Quote = {
        symbol: symbol.trim().toUpperCase(),
        currency: result.meta.currency ?? null,
        price,
        open: positiveNumber(result.meta.regularMarketOpen)
          ?? positiveNumber(priceDayRow?.open),
        high: positiveNumber(result.meta.regularMarketDayHigh),
        low: positiveNumber(result.meta.regularMarketDayLow),
        previousClose: previousRegularClose,
        // `regularMarketPrice` remains the latest regular-session close while
        // Yahoo reports PRE/POST/CLOSED. Preserve it explicitly so an accepted
        // extended trade can never force the header to fall back to the older
        // `previousRegularClose` as its main row.
        regularClose: price,
        previousRegularClose,
        change,
        changePercent,
        volume: result.meta.regularMarketVolume == null
          ? null : Math.round(result.meta.regularMarketVolume),
        latestTradingDay: priceDate,
        quoteTimestamp: new Date(timestamp * 1_000).toISOString(),
        session,
        priceSource: 'yahoo-chart-meta.regularMarketPrice',
        previousCloseSource,
      };
      return {
        data: quote,
        provider: this.id,
        freshness: {
          status,
          asOf: quote.quoteTimestamp ?? null,
          maxAgeSeconds: status === 'end-of-day' ? 86_400 : 60,
        },
        diagnostics: {
          providerStatus: 403,
          failureKind: 'upstream-entitlement-fallback',
          previousCloseSource,
        },
      };
    } catch (cause) {
      if (cause instanceof MarketDataError) throw cause;
      if (cause instanceof ZodError) {
        throw new MarketDataError('invalid-provider-response', 'Yahoo quote response did not match its validated schema');
      }
      throw cause;
    }
  }

  /**
   * The pre-market / after-hours print for the header's secondary row.
   *
   * Uses the SAME Yahoo chart endpoint as everything else, only with
   * `includePrePost=true` and a 5-minute grid, so this adds no new provider and
   * no browser polling — the caller renders it server-side alongside the quote.
   * Selection is delegated to {@link selectExtendedHoursQuote}, which accepts a
   * value only inside Yahoo's own declared pre/post windows.
   *
   * Returns null rather than throwing: a missing extended print is a normal
   * state (mid-session, a symbol with no extended trading), and it must never
   * take down the regular quote.
   */
  async getExtendedQuote(symbol: string): Promise<ExtendedHoursQuoteData | null> {
    const nowSeconds = Math.floor(this.now().valueOf() / 1_000);
    const requested = toProviderSymbol(symbol);
    const url = new URL(`${BASE_URL}/${encodeURIComponent(requested)}`);
    url.searchParams.set('interval', '5m');
    // Four days always spans a weekend back to the previous trading session,
    // which is what allows Friday's after-hours print to be found on a Sunday.
    url.searchParams.set('period1', String(nowSeconds - 4 * 86_400));
    url.searchParams.set('period2', String(nowSeconds));
    url.searchParams.set('includePrePost', 'true');
    try {
      const payload = await this.http.json({
        provider: this.id,
        operation: 'extended-hours-quote',
        route: '/api/market/quote/[symbol]',
        symbol,
        url,
        init: { cache: 'no-store' },
        timeoutMs: 10_000,
        maxAttempts: 1,
      });
      const parsed = chartSchema.parse(payload);
      const result = parsed.chart.result?.[0];
      if (!result || parsed.chart.error) return null;
      const canonical = result.meta.symbol?.trim().toUpperCase();
      if (canonical && canonical !== requested.trim().toUpperCase()) return null;
      const regularMarketTime = result.meta.regularMarketTime;
      if (!regularMarketTime) return null;
      const closes = result.indicators.quote[0]?.close ?? [];
      return selectExtendedHoursQuote({
        buckets: result.timestamp.map((time, index) => {
          const close = closes[index];
          return [time, typeof close === 'number' ? close : null] as const;
        }),
        preWindow: result.meta.currentTradingPeriod?.pre ?? null,
        postWindow: result.meta.currentTradingPeriod?.post ?? null,
        regularMarketTimeSeconds: regularMarketTime,
        provider: this.id,
        timeZone: result.meta.exchangeTimezoneName ?? US_EQUITY_TIMEZONE,
      });
    } catch {
      // An unavailable extended print is not a quote failure.
      return null;
    }
  }

  async getCandles(input: CandleRequest & { sourceInterval: CandleInterval }): Promise<NormalizedCandleResult> {
    const providerInterval = INTERVALS[input.sourceInterval];
    if (!providerInterval) throw new MarketDataError('unsupported', `Yahoo does not expose ${input.sourceInterval} as a source interval`);
    if (input.adjusted && !['1D', 'Week', 'Month'].includes(input.sourceInterval)) {
      throw new MarketDataError('unsupported', 'Adjusted intraday candles are not available from Yahoo Chart');
    }
    const bounds = input.period1 && input.period2
      ? { period1: input.period1, period2: input.period2 }
      : candleRangeBounds(input.range, this.now());
    const url = new URL(`${BASE_URL}/${encodeURIComponent(toProviderSymbol(input.symbol))}`);
    url.searchParams.set('interval', providerInterval);
    url.searchParams.set('period1', String(bounds.period1));
    url.searchParams.set('period2', String(bounds.period2));
    url.searchParams.set('includePrePost', input.session === 'extended' ? 'true' : 'false');
    url.searchParams.set('events', 'div,splits');
    const payload = await this.http.json({
      provider: this.id,
      operation: `candles-${input.sourceInterval}`,
      route: '/api/market/candles',
      symbol: input.symbol,
      url,
      init: { cache: 'no-store' },
      timeoutMs: 10_000,
      maxAttempts: 2,
    });
    try {
      const parsed = chartSchema.parse(payload);
      const result = parsed.chart.result?.[0];
      if (!result || parsed.chart.error) throw new MarketDataError('not-found', `No Yahoo candles were returned for ${input.symbol}`);
      if (result.timestamp.length > MAX_CANDLES) throw new MarketDataError('invalid-provider-response', 'Yahoo candle response exceeded the safe row limit');
      const quote = result.indicators.quote[0];
      const adjusted = result.indicators.adjclose?.[0]?.adjclose ?? [];
      const rows = result.timestamp.map((timestamp, index) => {
        const candle = validatedCandle({
          timestamp,
          open: quote.open?.[index], high: quote.high?.[index], low: quote.low?.[index], close: quote.close?.[index],
          adjustedClose: adjusted[index], volume: quote.volume?.[index],
          session: 'regular',
        });
        return input.adjusted && candle?.adjustedClose === undefined ? null : candle;
      });
      const normalized = normalizeCandles(rows);
      const candles = input.adjusted ? normalized.candles.map(applyAdjustment) : normalized.candles;
      if (!candles.length) throw new MarketDataError('insufficient-data', `No valid ${input.sourceInterval} candles were returned for ${input.symbol}`);
      const delayedByMinutes = result.meta.exchangeDataDelayedBy ?? null;
      const marketState = result.meta.marketState?.toUpperCase();
      const last = candles.at(-1)!;
      const isCurrent = Math.floor(this.now().valueOf() / 1_000) - last.timestamp <= intervalSeconds(input.sourceInterval) * 3;
      const dataStatus = ['1D', 'Week', 'Month'].includes(input.sourceInterval)
        ? 'end-of-day' as const
        : delayedByMinutes === 0 && isCurrent && ['REGULAR', 'PRE', 'POST'].includes(marketState ?? '')
          ? 'live' as const : 'delayed' as const;
      if (dataStatus === 'live') last.partial = true;
      if (input.sourceInterval === 'Week' || input.sourceInterval === 'Month') {
        const timeZone = result.meta.exchangeTimezoneName ?? 'UTC';
        last.partial = exchangePeriodKey(last.timestamp, timeZone, input.sourceInterval)
          === exchangePeriodKey(Math.floor(this.now().valueOf() / 1_000), timeZone, input.sourceInterval);
      }
      if (input.sourceInterval === '1D') {
        // Yahoo returns today's row while the session is still running, with the
        // live price as its close. That bucket is NOT a completed daily bar, and
        // marking it truthfully is what keeps the classic-pivot basis, the
        // "previous completed regular daily candle" comparison close and the S/R
        // touch/hold/break statistics off an unfinished day. PRE has no traded
        // regular session yet; POST/CLOSED means the regular session is done, so
        // the daily bar is complete.
        //
        // `marketState` is not always present on a Chart response, so when it is
        // missing the decision falls back to the app's verified exchange-session
        // classifier rather than to the reader's local clock.
        const timeZone = result.meta.exchangeTimezoneName ?? 'UTC';
        const nowSeconds = Math.floor(this.now().valueOf() / 1_000);
        const isToday = exchangePeriodKey(last.timestamp, timeZone, '1D')
          === exchangePeriodKey(nowSeconds, timeZone, '1D');
        const sessionNow = classifyUsEquitySession(new Date(nowSeconds * 1_000).toISOString(), timeZone);
        const sessionSaysForming = marketState
          ? ['PRE', 'PREPRE', 'REGULAR'].includes(marketState)
          : sessionNow === 'premarket' || sessionNow === 'regular';
        last.partial = isToday && sessionSaysForming;
      }
      const warnings = [
        ...(normalized.invalidCount ? [`Discarded ${normalized.invalidCount} invalid provider candles`] : []),
        ...(!input.adjusted && ['1D', 'Week', 'Month'].includes(input.sourceInterval) ? ['Historical prices are unadjusted'] : []),
      ];
      return {
        symbol: input.symbol,
        provider: this.id,
        attemptedProviders: [this.id],
        requestedInterval: input.interval,
        actualInterval: input.sourceInterval,
        sourceInterval: input.sourceInterval,
        requestedRange: input.range,
        actualStart: candles[0]?.timestamp ?? null,
        actualEnd: last.timestamp,
        exchangeTimezone: result.meta.exchangeTimezoneName ?? 'UTC',
        currency: result.meta.currency ?? null,
        pricePrecision: result.meta.priceHint ?? null,
        dataStatus,
        delayedByMinutes,
        adjusted: Boolean(input.adjusted),
        aggregated: false,
        cacheStatus: 'miss',
        candles,
        warnings,
        fallbackReason: null,
        splits: readSplits(result.events),
      };
    } catch (cause) {
      if (cause instanceof MarketDataError) throw cause;
      if (cause instanceof ZodError) throw new MarketDataError('invalid-provider-response', 'Yahoo Chart response did not match its validated schema');
      throw cause;
    }
  }
}
