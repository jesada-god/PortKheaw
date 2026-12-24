import { z } from 'zod';
import { MarketDataError, mapProviderFailure } from '../../errors';
import type { StockKeyFigures } from '@/src/lib/stock-detail/key-figures-view';
import { exchangeSessionDate, US_EQUITY_TIMEZONE } from '../../session';
import {
  companyProfileSchema,
  type CompanyProfile,
  type ProviderResult,
} from '../../types';

/**
 * Keyless company-profile source: Yahoo Finance `quoteSummary`.
 *
 * WHY IT COMES FIRST
 * It needs no key and carries the company's CURRENT business summary, sector,
 * industry, headcount, country, website, currency, exchange, market cap and
 * fiscal year end. The keyed providers behind it (Alpha Vantage OVERVIEW, FMP
 * profile) run out of quota, and FMP's summaries are years old and carry no
 * fiscal year end. It never carries a logo, which the profile service asks the
 * keyed provider for separately.
 *
 * THE HANDSHAKE
 * `quoteSummary` answers 401 without a session cookie plus a matching "crumb".
 * The cookie is set by any response from fc.yahoo.com (it 404s, which is fine),
 * and the crumb is read from /v1/test/getcrumb with that cookie. Both are cached
 * for this process and refreshed once if Yahoo rejects them.
 */

const SESSION_URL = 'https://fc.yahoo.com';
const CRUMB_URL = 'https://query2.finance.yahoo.com/v1/test/getcrumb';
const SUMMARY_URL = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary';
const PROFILE_MODULES = 'assetProfile,price,defaultKeyStatistics';
const CALENDAR_MODULES = 'calendarEvents';
const FIGURE_MODULES = 'summaryDetail,defaultKeyStatistics,financialData';
const TIMEOUT_MS = 8_000;
const SESSION_TTL_MS = 60 * 60_000;
const PROFILE_MAX_AGE_SECONDS = 24 * 60 * 60;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const rawNumber = z.object({ raw: z.number().optional() }).partial().nullish();

const summarySchema = z.object({
  quoteSummary: z.object({
    result: z.array(z.object({
      assetProfile: z.object({
        country: z.string().nullish(),
        website: z.string().nullish(),
        industry: z.string().nullish(),
        sector: z.string().nullish(),
        longBusinessSummary: z.string().nullish(),
        fullTimeEmployees: z.number().nullish(),
      }).nullish(),
      price: z.object({
        symbol: z.string().nullish(),
        longName: z.string().nullish(),
        shortName: z.string().nullish(),
        currency: z.string().nullish(),
        exchangeName: z.string().nullish(),
        quoteType: z.string().nullish(),
        marketCap: rawNumber,
      }).nullish(),
      defaultKeyStatistics: z.object({
        lastFiscalYearEnd: rawNumber,
        mostRecentQuarter: rawNumber,
      }).nullish(),
    })).nullable(),
    error: z.object({ code: z.string().nullish(), description: z.string().nullish() }).nullish(),
  }),
});

const calendarSchema = z.object({
  quoteSummary: z.object({
    result: z.array(z.object({
      calendarEvents: z.object({
        earnings: z.object({
          earningsDate: z.array(z.object({ raw: z.number().optional() })).nullish(),
          isEarningsDateEstimate: z.boolean().nullish(),
        }).nullish(),
      }).nullish(),
    })).nullable(),
  }),
});

const figuresSchema = z.object({
  quoteSummary: z.object({
    result: z.array(z.object({
      summaryDetail: z.object({
        currency: z.string().nullish(),
        previousClose: rawNumber,
        trailingPE: rawNumber,
        averageVolume: rawNumber,
        dividendYield: rawNumber,
        yield: rawNumber,
        fiftyTwoWeekLow: rawNumber,
        fiftyTwoWeekHigh: rawNumber,
      }).nullish(),
      defaultKeyStatistics: z.object({ trailingEps: rawNumber }).nullish(),
      financialData: z.object({ financialCurrency: z.string().nullish() }).nullish(),
    })).nullable(),
  }),
});

type Summary = NonNullable<z.infer<typeof summarySchema>['quoteSummary']['result']>[number];

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function website(value: string | null | undefined): string | null {
  const candidate = text(value);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function nonNegative(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Earnings per share, only when they are known to be in the share's currency.
 *
 * A foreign company reports in its own money while its US listing trades in
 * dollars. EPS × P/E landing on the share price proves the unit; without a P/E
 * the two currencies have to be the same one.
 */
function listedEps(input: {
  eps: number | null;
  pe: number | null;
  price: number | null;
  currency: string | null;
  reportingCurrency: string | null;
}): number | null {
  const { eps, pe, price, currency, reportingCurrency } = input;
  if (eps === null) return null;
  if (currency !== null && currency === reportingCurrency) return eps;
  if (pe === null || price === null) return null;
  return Math.abs(eps * pe - price) / price <= 0.15 ? eps : null;
}

export function normalizeKeyFigures(input: unknown): StockKeyFigures {
  const result = figuresSchema.parse(input).quoteSummary.result?.[0];
  if (!result) throw new MarketDataError('invalid-symbol', 'No key figures found');
  const detail = result.summaryDetail;
  const trailingPe = positive(detail?.trailingPE?.raw);
  const eps = result.defaultKeyStatistics?.trailingEps?.raw;
  // A fund reports what it pays out under `yield`, a company under `dividendYield`.
  const paid = positive(detail?.dividendYield?.raw) ?? positive(detail?.yield?.raw);
  return {
    yearLow: positive(detail?.fiftyTwoWeekLow?.raw),
    yearHigh: positive(detail?.fiftyTwoWeekHigh?.raw),
    trailingPe,
    trailingEps: listedEps({
      eps: typeof eps === 'number' && Number.isFinite(eps) ? eps : null,
      pe: trailingPe,
      price: positive(detail?.previousClose?.raw),
      currency: text(detail?.currency),
      reportingCurrency: text(result.financialData?.financialCurrency),
    }),
    averageVolume: positive(detail?.averageVolume?.raw),
    dividendYieldPercent: paid === null ? null : paid * 100,
  };
}

function epochDate(value: number | null | undefined): Date | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value * 1_000);
  return Number.isNaN(date.valueOf()) ? null : date;
}

/**
 * Yahoo splits Nasdaq by listing tier and runs "NYSEArca" together. The rest of
 * the product says "NASDAQ" and "NYSE Arca", and the header prints whatever name
 * the profile carries.
 */
const EXCHANGE_NAMES: Record<string, string> = {
  NasdaqGS: 'NASDAQ',
  NasdaqGM: 'NASDAQ',
  NasdaqCM: 'NASDAQ',
  NYSEArca: 'NYSE Arca',
};

function exchangeName(value: string | null | undefined): string | null {
  const name = text(value);
  return name === null ? null : EXCHANGE_NAMES[name] ?? name;
}

/**
 * `BRK.B` is how this app writes share classes; Yahoo writes `BRK-B`. Exchange
 * suffixes such as `PTT.BK` or `SHOP.TO` are two or more letters and are kept.
 */
export function toYahooSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  return /^[A-Z0-9]+\.[A-Z]$/.test(upper) ? upper.replace('.', '-') : upper;
}

export function normalizeYahooProfile(input: unknown, symbol: string): CompanyProfile {
  const parsed = summarySchema.parse(input);
  const result: Summary | undefined = parsed.quoteSummary.result?.[0];
  if (!result) {
    throw new MarketDataError('invalid-symbol', `No company profile found for ${symbol}`);
  }
  const asset = result.assetProfile;
  const price = result.price;
  const stats = result.defaultKeyStatistics;
  const name = text(price?.longName) ?? text(price?.shortName);
  if (!name) {
    throw new MarketDataError('invalid-provider-response', 'Yahoo profile did not contain a company name');
  }
  const fiscalYearEnd = epochDate(stats?.lastFiscalYearEnd?.raw);
  const latestQuarter = epochDate(stats?.mostRecentQuarter?.raw);
  const employees = nonNegative(asset?.fullTimeEmployees);

  return companyProfileSchema.parse({
    symbol,
    name,
    description: text(asset?.longBusinessSummary),
    exchange: exchangeName(price?.exchangeName),
    currency: text(price?.currency),
    country: text(asset?.country),
    sector: text(asset?.sector),
    industry: text(asset?.industry),
    website: website(asset?.website),
    logoUrl: null,
    marketCapitalization: nonNegative(price?.marketCap?.raw),
    employees: employees === null ? null : Math.trunc(employees),
    fiscalYearEnd: fiscalYearEnd ? MONTHS[fiscalYearEnd.getUTCMonth()] : null,
    latestQuarter: latestQuarter ? latestQuarter.toISOString().slice(0, 10) : null,
  });
}

interface YahooSession {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

let sharedSession: Promise<YahooSession> | null = null;
let sharedSessionExpiresAt = 0;

function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (response.headers.get('set-cookie') ?? '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  return cookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((pair): pair is string => Boolean(pair && pair.includes('=')))
    .join('; ');
}

export class YahooProfileProvider {
  readonly id = 'yahoo-finance-profile';

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async request(
    url: string | URL,
    headers: Record<string, string>,
    redirect: RequestRedirect = 'follow',
  ): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/plain,*/*', ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
        redirect,
      });
    } catch (cause) {
      throw mapProviderFailure({ cause });
    }
  }

  private async openSession(): Promise<YahooSession> {
    // 'manual' so the Set-Cookie on the first hop is not lost to a redirect.
    const seed = await this.request(SESSION_URL, {}, 'manual');
    const cookie = cookieHeader(seed);
    if (!cookie) throw new MarketDataError('upstream-unavailable', 'Yahoo did not issue a session cookie');
    const crumbResponse = await this.request(CRUMB_URL, { Cookie: cookie });
    if (!crumbResponse.ok) throw mapProviderFailure({ status: crumbResponse.status });
    const crumb = (await crumbResponse.text()).trim();
    if (!crumb || crumb.length > 64 || /[<{\s]/.test(crumb)) {
      throw new MarketDataError('upstream-unavailable', 'Yahoo did not issue a usable crumb');
    }
    return { cookie, crumb, expiresAt: this.now() + SESSION_TTL_MS };
  }

  private session(forceRefresh: boolean): Promise<YahooSession> {
    if (forceRefresh || !sharedSession || sharedSessionExpiresAt <= this.now()) {
      sharedSessionExpiresAt = this.now() + SESSION_TTL_MS;
      const opening = this.openSession();
      sharedSession = opening;
      opening.catch(() => {
        if (sharedSession === opening) {
          sharedSession = null;
          sharedSessionExpiresAt = 0;
        }
      });
    }
    return sharedSession as Promise<YahooSession>;
  }

  private async fetchSummary(symbol: string, modules: string, forceRefresh: boolean): Promise<Response> {
    const session = await this.session(forceRefresh);
    const url = new URL(`${SUMMARY_URL}/${encodeURIComponent(toYahooSymbol(symbol))}`);
    url.searchParams.set('modules', modules);
    url.searchParams.set('crumb', session.crumb);
    return this.request(url, { Cookie: session.cookie });
  }

  /** One `quoteSummary` read, with the session renewed once if it was refused. */
  private async readSummary(rawSymbol: string, modules: string): Promise<{ symbol: string; payload: unknown }> {
    const symbol = rawSymbol.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9.^=-]{0,19}$/.test(symbol)) {
      throw new MarketDataError('invalid-request', 'Yahoo profile does not support this symbol format');
    }

    let response = await this.fetchSummary(symbol, modules, false);
    if (response.status === 401 || response.status === 403) {
      response = await this.fetchSummary(symbol, modules, true);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (cause) {
      throw mapProviderFailure({ status: response.status, cause });
    }
    if (response.status === 404) {
      throw new MarketDataError('invalid-symbol', `No company profile found for ${symbol}`);
    }
    if (!response.ok) throw mapProviderFailure({ status: response.status });
    return { symbol, payload };
  }

  /**
   * The next report date and whether it is still an estimate. `null` when Yahoo
   * has no date, or gives a range rather than one day.
   */
  async getEarningsDate(rawSymbol: string): Promise<{ date: string; isEstimate: boolean | null } | null> {
    const { payload } = await this.readSummary(rawSymbol, CALENDAR_MODULES);
    const parsed = calendarSchema.safeParse(payload);
    if (!parsed.success) {
      throw new MarketDataError('invalid-provider-response', 'Yahoo calendar did not match its contract');
    }
    const earnings = parsed.data.quoteSummary.result?.[0]?.calendarEvents?.earnings;
    const dates = earnings?.earningsDate ?? [];
    const instant = dates.length === 1 ? epochDate(dates[0]?.raw) : null;
    const date = instant ? exchangeSessionDate(instant.toISOString(), US_EQUITY_TIMEZONE) : null;
    return date ? { date, isEstimate: earnings?.isEarningsDateEstimate ?? null } : null;
  }

  async getKeyFigures(rawSymbol: string): Promise<StockKeyFigures> {
    const { payload } = await this.readSummary(rawSymbol, FIGURE_MODULES);
    try {
      return normalizeKeyFigures(payload);
    } catch (cause) {
      if (cause instanceof MarketDataError) throw cause;
      throw new MarketDataError('invalid-provider-response', 'Yahoo key figures did not match their contract');
    }
  }

  async getCompanyProfile(rawSymbol: string): Promise<ProviderResult<CompanyProfile>> {
    const { symbol, payload } = await this.readSummary(rawSymbol, PROFILE_MODULES);

    let data: CompanyProfile;
    try {
      data = normalizeYahooProfile(payload, symbol);
    } catch (cause) {
      if (cause instanceof MarketDataError) throw cause;
      throw new MarketDataError('invalid-provider-response', 'Yahoo profile did not match its contract');
    }
    return {
      data,
      provider: this.id,
      freshness: {
        status: 'cached',
        asOf: data.latestQuarter ? `${data.latestQuarter}T00:00:00.000Z` : null,
        maxAgeSeconds: PROFILE_MAX_AGE_SECONDS,
      },
    };
  }
}
