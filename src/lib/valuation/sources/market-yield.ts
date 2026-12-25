import 'server-only';
import { z } from 'zod';
import { ProviderHttpClient } from '@/src/lib/market-data/provider-http';
import type { YieldPoint } from './treasury';

const schema = z.object({ chart: z.object({ result: z.array(z.object({
  timestamp: z.array(z.number()),
  indicators: z.object({ quote: z.array(z.object({ close: z.array(z.number().positive().nullable()) })).min(1) }),
})).min(1) }) });

/** Daily closes of the traded 10-year yield index, quoted in percent. */
export async function loadMarketYields(http: Pick<ProviderHttpClient, 'json'> = new ProviderHttpClient()): Promise<YieldPoint[]> {
  const url = new URL('https://query1.finance.yahoo.com/v8/finance/chart/%5ETNX?range=1mo&interval=1d');
  const { chart } = schema.parse(await http.json({
    provider: 'yahoo-finance-chart', operation: 'yields', route: 'valuation', symbol: '^TNX', url, maxAttempts: 2, init: { cache: 'no-store' },
  }));
  const { timestamp, indicators } = chart.result[0]!;
  return timestamp.flatMap((seconds, index) => {
    const close = indicators.quote[0]!.close[index];
    return close ? [{ date: new Date(seconds * 1000).toISOString().slice(0, 10), value: close / 100 }] : [];
  });
}
