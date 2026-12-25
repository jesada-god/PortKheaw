import { watchRoute } from '@/src/lib/ops/watch-route';
import { NextResponse } from 'next/server';
import { AlertsRepository } from '@/src/lib/alerts/repository';
import { barDayKey } from '@/src/lib/analytics/trading-day';
import { getCandleMarketDataService } from '@/src/lib/market-data/candles';
import { hideDataSources } from '@/src/lib/market-data/public-source';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { PortfolioRepository } from '@/src/lib/portfolio/repository';
import { alertsFor, loadPosition, type SplitHistory } from '@/src/lib/stock-context/load';
import type { StockContext } from '@/src/lib/stock-context/types';
import { createClient } from '@/src/lib/supabase/server';

/*
 * GET /api/stock-context/{symbol} — what belongs to the signed-in reader on this
 * stock's chart: their position and their price alerts. Both reads go through
 * their own RLS-scoped client. Never cached.
 */
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };
const SIGNED_OUT: StockContext = { signedIn: false, position: { status: 'none' }, alerts: [] };

async function splitHistory(symbol: string, since: string): Promise<SplitHistory> {
  // Whole days, so repeat visits share one cached answer.
  const today = Math.floor(Date.now() / 86_400_000) * 86_400;
  const { data } = await getCandleMarketDataService().getCandles({
    symbol, interval: '1D', range: '5y', adjusted: false, session: 'regular',
    period1: Math.floor(Date.parse(`${since.slice(0, 10)}T00:00:00Z`) / 1_000) - 10 * 86_400,
    period2: today + 86_400,
  });
  if (!data.splits) throw new Error('split history is missing');
  return {
    splits: data.splits.map((split) => ({ at: barDayKey(split.timestamp), ratio: split.ratio })),
    closes: data.candles.map((candle) => ({ date: barDayKey(candle.timestamp), close: candle.close })),
  };
}

async function getHandler(_request: Request, context: { params: Promise<{ symbol: string }> }) {
  const symbol = symbolSchema.safeParse((await context.params).symbol);
  if (!symbol.success) return NextResponse.json({ error: 'invalid-symbol' }, { status: 400, headers: NO_STORE });
  const client = await createClient();
  const user = client ? (await client.auth.getUser()).data.user : null;
  if (!client || !user) return NextResponse.json(SIGNED_OUT, { headers: NO_STORE });

  const report = (part: string) => (cause: unknown) => {
    console.error(JSON.stringify({ event: 'stock_context_failed', part, detail: cause instanceof Error ? cause.message : 'database error' }));
    return null;
  };
  const [position, alerts] = await Promise.all([
    new PortfolioRepository(client).getAll()
      .then((portfolios) => loadPosition(symbol.data, portfolios, (since) => splitHistory(symbol.data, since)))
      .catch(report('position')),
    new AlertsRepository(client, user.id).list().then((list) => alertsFor(symbol.data, list)).catch(report('alerts')),
  ]);
  const body: StockContext = { signedIn: true, position: position ?? { status: 'unavailable' }, alerts };
  return NextResponse.json(hideDataSources(body), { headers: NO_STORE });
}

export const GET = watchRoute('stock-context', getHandler);
