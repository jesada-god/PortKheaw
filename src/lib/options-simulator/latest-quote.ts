import type { MarketDataEnvelope, Quote } from '@/src/lib/market-data/types';
import type { DataStatus } from './types';

export interface LatestQuote { price: number | null; status: DataStatus; asOf: string | null; provider: string | null }

/** The latest share price, or a quote without a price when there is none. Rejects when it cannot be asked for. */
export async function fetchLatestQuote(symbol: string, signal: AbortSignal): Promise<LatestQuote> {
  const response = await fetch(`/api/market/quote/${encodeURIComponent(symbol)}`, { signal });
  const envelope = await response.json() as MarketDataEnvelope<Quote>;
  const price = envelope.data?.price ?? null;
  const freshness = envelope.meta?.freshness?.status;
  return {
    price,
    status: !price ? 'unavailable' : freshness === 'realtime' ? 'live' : freshness === 'stale' ? 'stale' : 'delayed',
    asOf: envelope.meta?.freshness?.asOf ?? envelope.meta?.timestamp ?? null,
    provider: envelope.meta?.provider ?? null,
  };
}
