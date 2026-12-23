import { describe, expect, it, vi } from 'vitest';
import { normalizeYahooProfile, toYahooSymbol, YahooProfileProvider } from './profile';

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
      exchange: 'NasdaqGS',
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
});
