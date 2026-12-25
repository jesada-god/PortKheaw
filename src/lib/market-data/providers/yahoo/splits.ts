import 'server-only';
import { z } from 'zod';
import { ProviderHttpClient } from '../../provider-http';
import type { StockSplit } from '@/src/lib/financials/types';

const BASE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';

const schema = z.object({
  chart: z.object({
    result: z.array(z.object({
      events: z.object({
        splits: z.record(z.string(), z.object({
          date: z.number(),
          numerator: z.number().positive(),
          denominator: z.number().positive(),
        })).optional(),
      }).optional(),
    })).nullable(),
  }),
});

/**
 * A spin-off is listed as a "split" of, say, 1281:1000. It changes the price, not
 * the number of shares, so it must never rescale earnings per share. A real split
 * is a ratio of small whole numbers.
 */
export function isShareSplit(numerator: number, denominator: number): boolean {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator === denominator) return false;
  return Math.min(numerator, denominator) <= 5 && Math.max(numerator, denominator) <= 1000;
}

export async function loadShareSplits(
  providerSymbol: string,
  http: Pick<ProviderHttpClient, 'json'> = new ProviderHttpClient(),
): Promise<StockSplit[]> {
  const url = new URL(`${BASE_URL}/${encodeURIComponent(providerSymbol)}`);
  url.searchParams.set('range', '10y');
  url.searchParams.set('interval', '3mo');
  url.searchParams.set('events', 'split');
  const payload = schema.parse(await http.json({
    provider: 'yahoo-finance-chart', operation: 'splits', route: 'company-financials', symbol: providerSymbol, url, maxAttempts: 2, init: { cache: 'no-store' },
  }));
  const result = payload.chart.result?.[0];
  if (!result) throw new Error('Split history returned no result');
  return Object.values(result.events?.splits ?? {})
    .filter((split) => isShareSplit(split.numerator, split.denominator))
    .map((split) => ({
      date: new Date(split.date * 1000).toISOString().slice(0, 10),
      ratio: split.numerator / split.denominator,
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
