import { watchRoute } from '@/src/lib/ops/watch-route';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { guardAuthenticatedMarketRoute } from '@/src/lib/market-data/api-access';
import { getCandleMarketDataService } from '@/src/lib/market-data/candles';
import { candleIntervalSchema } from '@/src/lib/market-data/candles/contracts';
import { MarketDataError } from '@/src/lib/market-data/errors';
import { gatewayRouteResponse } from '@/src/lib/market-data/gateway/route';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { calculateClassicPivotLevels } from '@/src/components/stock/option-tool-chart/pivot-levels';

const querySchema = z.object({
  symbol: symbolSchema,
  timeframe: candleIntervalSchema,
});

/**
 * Classic pivot levels for the Stock Planner.
 *
 * The stock page used to call this for its S/R overlay; it now builds
 * Supply/Demand zones from the bars it already has, so the planner — reachable
 * only with a session and `planner.stock` — is the one caller left. By the
 * public-surface rule (an endpoint is public only when a signed-out page needs
 * it) it therefore requires a session.
 */
async function getHandler(request: NextRequest) {
  const access = await guardAuthenticatedMarketRoute(request, 'chart-levels');
  if (access.refusal) return access.refusal;
  return gatewayRouteResponse(request, async () => {
    const query = querySchema.parse({
      symbol: request.nextUrl.searchParams.get('symbol'),
      timeframe: request.nextUrl.searchParams.get('timeframe'),
    });
    const basisInterval = query.timeframe === 'Week' ? 'Week' as const : '1D' as const;
    const result = await getCandleMarketDataService().getCandles({
      symbol: query.symbol,
      interval: basisInterval,
      range: basisInterval === 'Week' ? '1y' : '1m',
      adjusted: false,
      session: 'regular',
    });
    const bars = result.data;
    const source = bars.candles.filter((bar) => !bar.partial).at(-1);
    if (!source) {
      throw new MarketDataError('insufficient-data', `No completed ${basisInterval} bar is available for classic pivot levels`);
    }
    return {
      data: {
        symbol: bars.symbol,
        basisInterval,
        sourceTime: source.timestamp,
        provider: bars.provider,
        ...calculateClassicPivotLevels(source),
      },
      provider: bars.provider,
    };
  });
}

export const GET = watchRoute('chart-levels', getHandler);
