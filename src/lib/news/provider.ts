import 'server-only';
import { serverEnv } from '@/src/config/env/server';
import { AlpacaNewsProvider } from './providers/alpaca';
import { NewsApiProvider } from './providers/newsapi';
import { NewsProviderError, type NewsProvider, type NewsProviderId } from './providers/contract';

export interface NewsProviderSettings {
  provider: NewsProviderId;
  alpacaKeyId: string | undefined;
  alpacaSecretKey: string | undefined;
  newsApiKey: string | undefined;
  /** Charges one NewsAPI request to the day's allowance; false when it is spent. */
  reserveNewsApiRequest: () => Promise<boolean>;
}

/**
 * The one configured news source.
 *
 * A failure of the chosen source is reported, never papered over by the other:
 * NewsAPI's free plan is licensed for development only, so falling back to it in
 * production has to be somebody's decision.
 */
export function createNewsProvider(settings: NewsProviderSettings): NewsProvider {
  if (settings.provider === 'newsapi') {
    if (!settings.newsApiKey) {
      throw new NewsProviderError('NEWS_PROVIDER_NOT_CONFIGURED', 'NEWS_API_KEY is not set');
    }
    return new NewsApiProvider(settings.newsApiKey, settings.reserveNewsApiRequest);
  }
  if (!settings.alpacaKeyId || !settings.alpacaSecretKey) {
    throw new NewsProviderError('NEWS_PROVIDER_NOT_CONFIGURED', 'Alpaca credentials are not set');
  }
  return new AlpacaNewsProvider({ keyId: settings.alpacaKeyId, secretKey: settings.alpacaSecretKey });
}

export function getNewsProvider(reserveNewsApiRequest: () => Promise<boolean>): NewsProvider {
  return createNewsProvider({
    provider: serverEnv.NEWS_PROVIDER,
    alpacaKeyId: serverEnv.ALPACA_API_KEY_ID,
    alpacaSecretKey: serverEnv.ALPACA_API_SECRET_KEY,
    newsApiKey: serverEnv.NEWS_API_KEY,
    reserveNewsApiRequest,
  });
}
