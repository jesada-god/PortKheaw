import 'server-only';

import { finalizedBars, normalizeCanonicalBars } from '@/src/lib/analytics/canonical-bars';
import { detectSupplyDemandZones, type SupplyDemandDetection } from '@/src/lib/analytics/supply-demand';
import { getCandleMarketDataService } from '@/src/lib/market-data/candles';
import { within } from './within';

const WAIT_MS = 2_500;

/**
 * The zones the Chart tab draws when it is first opened: the same request, bars
 * and detector, so the summary above the tabs quotes the same prices. The
 * request must stay equal to the chart's default (daily, one year, adjusted).
 * `null` when the candles are down or slow; the summary then names no level.
 */
export async function loadDailyZones(symbol: string): Promise<SupplyDemandDetection | null> {
  return within(
    getCandleMarketDataService()
      .getCandles({ symbol, interval: '1D', range: '1y', adjusted: true, session: 'regular' })
      .then(({ data }) => detectSupplyDemandZones(
        finalizedBars(normalizeCanonicalBars(data.candles.map((candle) => ({
          time: candle.timestamp, open: candle.open, high: candle.high, low: candle.low, close: candle.close, partial: candle.partial,
        })))).map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
      )),
    WAIT_MS,
  );
}
