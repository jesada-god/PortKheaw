import { describe, expect, it, vi } from 'vitest';
import { normalizeNextYearEps, normalizeWholeCompany,
  normalizeYahooProfile, toYahooSymbol, YahooProfileProvider } from './profile';

const summary = {
  quoteSummary: {
    result: [{
      assetProfile: {
        country: 'United States',
        website: 'https://www.apple.com',
        industry: 'Consumer Electronics',
        sector: 'Technology',
        longBusinessSummary: 'Apple Inc. designs, manufactures, and markets smartphones.',
        fullTimeEmployees: 167000,
      },
      price: {
        symbol: 'AAPL',
        longName: 'Apple Inc.',
        currency: 'USD',
        exchangeName: 'NasdaqGS',
        marketCap: { raw: 4_963_321_774_080 },
      },
      defaultKeyStatistics: {
        lastFiscalYearEnd: { raw: 1_790_380_800 },
        mostRecentQuarter: { raw: 1_790_380_800 },
      },
    }],
    error: null,
  },
};

function response(body: unknown, init: ResponseInit & { cookie?: string } = {}): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (init.cookie) headers.append('set-cookie', init.cookie);
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: init.status ?? 200, headers });
}

describe('Yahoo company profile', () => {
  it('normalizes a quoteSummary into the profile contract', () => {
    expect(normalizeYahooProfile(summary, 'AAPL')).toEqual({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      description: 'Apple Inc. designs, manufactures, and markets smartphones.',
      // The product's own name for the venue, not Yahoo's listing tier.
      exchange: 'NASDAQ',
      currency: 'USD',
      country: 'United States',
      sector: 'Technology',
      industry: 'Consumer Electronics',
      website: 'https://www.apple.com/',
      logoUrl: null,
      marketCapitalization: 4_963_321_774_080,
      employees: 167000,
      fiscalYearEnd: 'September',
      latestQuarter: '2026-09-26',
    });
  });

  it('maps share classes to Yahoo form and keeps exchange suffixes', () => {
    expect(toYahooSymbol('brk.b')).toBe('BRK-B');
    expect(toYahooSymbol('PTT.BK')).toBe('PTT.BK');
    expect(toYahooSymbol('AAPL')).toBe('AAPL');
  });

  it('opens a cookie + crumb session, then reads the profile', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://fc.yahoo.com')) return response('', { status: 404, cookie: 'A3=abc; Domain=.yahoo.com; Path=/' });
      if (url.includes('getcrumb')) return new Response('crumb123', { status: 200 });
      return response(summary);
    });
    const provider = new YahooProfileProvider(fetchImpl as unknown as typeof fetch);
    const result = await provider.getCompanyProfile('AAPL');
    expect(result.provider).toBe('yahoo-finance-profile');
    expect(result.data.name).toBe('Apple Inc.');
    const summaryCall = fetchImpl.mock.calls.find(([url]) => String(url).includes('quoteSummary'));
    expect(String(summaryCall?.[0])).toContain('crumb=crumb123');
  });

  it('reports an unknown symbol as invalid-symbol', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://fc.yahoo.com')) return response('', { status: 404, cookie: 'A3=abc' });
      if (url.includes('getcrumb')) return new Response('crumb123', { status: 200 });
      return response({ quoteSummary: { result: null, error: { code: 'Not Found', description: 'Quote not found' } } }, { status: 404 });
    });
    const provider = new YahooProfileProvider(fetchImpl as unknown as typeof fetch);
    await expect(provider.getCompanyProfile('ZZZZQ')).rejects.toMatchObject({ code: 'invalid-symbol' });
  });

  it('reads the report date as a New York day, with its estimate flag', async () => {
    const calendar = (earnings: unknown) => {
      const fetchImpl = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.startsWith('https://fc.yahoo.com')) return response('', { status: 404, cookie: 'A3=abc' });
        if (url.includes('getcrumb')) return new Response('crumb123', { status: 200 });
        return response({ quoteSummary: { result: [{ calendarEvents: { earnings } }], error: null } });
      });
      return new YahooProfileProvider(fetchImpl as unknown as typeof fetch).getEarningsDate('NVDA');
    };
    // 2027-02-25T01:00Z is still the evening of the 24th in New York.
    const evening = Date.parse('2027-02-25T01:00:00.000Z') / 1_000;
    await expect(calendar({ earningsDate: [{ raw: evening }], isEarningsDateEstimate: true }))
      .resolves.toEqual({ date: '2027-02-24', isEstimate: true });
    await expect(calendar({ earningsDate: [{ raw: evening }] }))
      .resolves.toEqual({ date: '2027-02-24', isEstimate: null });
    // Two dates are a window, not a day.
    await expect(calendar({ earningsDate: [{ raw: evening }, { raw: evening + 400_000 }], isEarningsDateEstimate: false }))
      .resolves.toBeNull();
    await expect(calendar(null)).resolves.toBeNull();
  });
});

describe('whole-company figures', () => {
  const answer = (change: { price?: object; stats?: object; pe?: number; financial?: object } = {}) => ({ quoteSummary: { result: [{
    price: { currency: 'USD', regularMarketPrice: { raw: 348.11 }, marketCap: { raw: 1_805_463_060_480 }, ...change.price },
    summaryDetail: { trailingPE: { raw: change.pe ?? 22.560595 } },
    defaultKeyStatistics: {
      impliedSharesOutstanding: { raw: 5_186_472_994 }, trailingEps: { raw: 15.43 }, netIncomeToCommon: { raw: 2_527_571_476_480 }, mostRecentQuarter: { raw: 1_790_726_400 }, ...change.stats,
    },
    financialData: { financialCurrency: 'TWD', totalRevenue: { raw: 4_944_817_553_408 }, ...change.financial },
  }] } });
  it('turns a foreign company\'s sales into dollars at the rate its own profit shows', () => {
    const figures = normalizeWholeCompany(answer())!;
    expect(figures).toMatchObject({ shares: 5_186_472_994, eps: 15.43, periodEnd: '2026-09-30' });
    expect(figures.revenue! / 4_944_817_553_408).toBeCloseTo((15.43 * 5_186_472_994) / 2_527_571_476_480, 10);
  });
  it('has no sales figure when a loss leaves the rate unknown, and no EPS in an unproven currency', () => {
    expect(normalizeWholeCompany(answer({ stats: { netIncomeToCommon: { raw: -5 } } }))?.revenue).toBeNull();
    expect(normalizeWholeCompany(answer({ pe: 700 }))).toMatchObject({ eps: null, revenue: null });
  });
  it('uses sales as reported by a company that reports in dollars', () => {
    expect(normalizeWholeCompany(answer({ financial: { financialCurrency: 'USD', totalRevenue: { raw: 500 } } }))?.revenue).toBe(500);
  });
  it('refuses a listing that does not trade in dollars', () => {
    expect(normalizeWholeCompany(answer({ price: { currency: 'TWD' } }))).toBeNull();
  });
});

describe('next year\'s earnings forecasts', () => {
  const quote = (change: object) => ({ symbol: 'NEW', currency: 'USD', financialCurrency: 'USD', epsForward: 5, epsTrailingTwelveMonths: 1, ...change });
  const read = (...result: object[]) => [...normalizeNextYearEps({ quoteResponse: { result } })];
  it('are taken in dollars only', () => {
    expect(read(quote({}), quote({ symbol: 'CAD', currency: 'CAD' }), quote({ symbol: 'NONE', epsForward: null }))).toEqual([['NEW', 5]]);
  });
  it('drop a foreign company whose forecast looks unconverted', () => {
    expect(read(quote({ financialCurrency: 'CNY', epsForward: 42, epsTrailingTwelveMonths: 6.7 }), quote({ symbol: 'OK', financialCurrency: 'TWD', epsForward: 23, epsTrailingTwelveMonths: 15 }))).toEqual([['OK', 23]]);
  });
});
