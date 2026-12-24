import 'server-only';

import { getCandleMarketDataService } from '@/src/lib/market-data/candles';
import type { MiniChartPoint } from './mini-chart-view';
import { within } from './within';

const WAIT_MS = 2_500;

/**
 * Three months of finished daily closes, from the same candle service and cache
 * the Chart tab reads. `null` when it is down or slow: the page opens without
 * the small chart and the full one can still be asked for.
 */
export async function loadMiniChart(symbol: string): Promise<MiniChartPoint[] | null> {
  return within(
    getCandleMarketDataService()
      .getCandles({ symbol, interval: '1D', range: '3m', adjusted: true, session: 'regular' })
      .then((result) => result.data.candles
        .filter((candle) => candle.partial !== true && candle.close > 0)
        .map((candle) => ({
          date: new Date(candle.timestamp * 1_000).toISOString().slice(0, 10),
          close: candle.close,
        }))),
    WAIT_MS,
  );
}
