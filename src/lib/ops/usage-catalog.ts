/**
 * The outside services whose requests are counted, by the host they are asked
 * at. Server side only: these names never belong in a reader's script.
 */
interface UsageProvider {
  id: string;
  name: string;
  hosts: readonly string[];
  /** Requests a day, only where the service itself has told us. */
  dailyLimit?: number;
}

export const USAGE_PROVIDERS: readonly UsageProvider[] = [
  // Its own refusal says "our standard API rate limit is 25 requests per day".
  { id: 'alpha-vantage', name: 'Alpha Vantage', hosts: ['alphavantage.co'], dailyLimit: 25 },
  { id: 'fmp', name: 'FMP', hosts: ['financialmodelingprep.com'] },
  { id: 'polygon', name: 'Polygon', hosts: ['polygon.io'] },
  { id: 'gemini', name: 'Gemini', hosts: ['generativelanguage.googleapis.com'] },
  { id: 'logo-dev', name: 'Logo.dev', hosts: ['logo.dev'] },
  { id: 'alpaca', name: 'Alpaca', hosts: ['alpaca.markets'] },
  { id: 'yahoo', name: 'Yahoo', hosts: ['yahoo.com'] },
  { id: 'finnhub', name: 'Finnhub', hosts: ['finnhub.io'] },
  { id: 'newsapi', name: 'NewsAPI', hosts: ['newsapi.org'] },
  { id: 'sec', name: 'SEC', hosts: ['sec.gov'] },
  { id: 'nasdaq', name: 'Nasdaq', hosts: ['nasdaq.com', 'nasdaqtrader.com'] },
  { id: 'stooq', name: 'Stooq', hosts: ['stooq.com'] },
  { id: 'biquote', name: 'Biquote', hosts: ['biquote.io'] },
  { id: 'treasury', name: 'US Treasury', hosts: ['treasury.gov'] },
  { id: 'fred', name: 'FRED', hosts: ['stlouisfed.org'] },
  { id: 'frankfurter', name: 'Frankfurter', hosts: ['frankfurter.dev', 'frankfurter.app'] },
];

/** Which service a host belongs to; null for our own database and everything else. */
export function usageProviderOf(host: string): string | null {
  const name = host.toLowerCase();
  return USAGE_PROVIDERS.find(({ hosts }) => hosts.some((one) => name === one || name.endsWith(`.${one}`)))?.id ?? null;
}

/** `PROVIDER_DAILY_LIMITS=fmp=250,polygon=1000` fills in, or replaces, what is known above. */
export function usageLimits(value = process.env.PROVIDER_DAILY_LIMITS): ReadonlyMap<string, number> {
  const limits = new Map(USAGE_PROVIDERS.flatMap(({ id, dailyLimit }) => dailyLimit ? [[id, dailyLimit] as const] : []));
  for (const part of (value ?? '').split(',')) {
    const [id, limit] = part.split('=').map((text) => text.trim());
    if (id && limit && /^[1-9]\d{0,8}$/.test(limit) && USAGE_PROVIDERS.some((one) => one.id === id)) limits.set(id, Number(limit));
  }
  return limits;
}
