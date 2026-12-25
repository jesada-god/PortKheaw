import { watchRoute } from '@/src/lib/ops/watch-route';
import { NextResponse } from 'next/server';
import { calculateOptionLedger } from '@/src/lib/portfolio/options/calculations';
import { optionMarketDate } from '@/src/lib/portfolio/options/settlement';
import { PortfolioRepository } from '@/src/lib/portfolio/repository';
import type { HeldOption } from '@/src/lib/options-simulator/held-options';
import { createClient } from '@/src/lib/supabase/server';
import { withEntitledCacheHeaders } from '@/src/lib/subscription/entitled-response';
import { guardRouteEntitlement } from '@/src/lib/subscription/server-entitlement';

/**
 * The option contracts the reader still holds, straight from their own ledger.
 *
 * No market data is read here. Loading a chain for every held contract would spend
 * provider quota on contracts nobody taps, so the page asks the ordinary chain
 * route for the one that is chosen, and that route decides what the plan may see.
 */
async function getHandler() {
  const gate = await guardRouteEntitlement('simulator.what_if');
  if (gate.denied) return gate.denied;
  const { tier } = gate.entitlement;
  const client = await createClient();
  const user = client ? (await client.auth.getUser()).data.user : null;
  if (!client || !user) return withEntitledCacheHeaders(NextResponse.json({ data: null, error: { code: 'authentication-required' } }, { status: 401 }), tier);
  try {
    const marketDate = optionMarketDate();
    const portfolios = (await new PortfolioRepository(client).getAll()).filter((portfolio) => !portfolio.archivedAt);
    const items: HeldOption[] = portfolios
      .flatMap((portfolio) => calculateOptionLedger(portfolio.transactions).positions
        // A contract on its last day has no time left to simulate.
        .filter((position) => position.status === 'open' && position.expirationDate > marketDate)
        .map((position) => ({
          id: `${portfolio.id}:${position.key}`,
          portfolioName: portfolio.name,
          symbol: position.underlyingSymbol,
          optionKind: position.optionKind,
          side: position.side,
          strike: position.strikePrice,
          expiration: position.expirationDate,
          contracts: position.contracts,
          multiplier: position.multiplier,
          premium: position.averagePremium,
        })))
      .sort((left, right) => left.expiration.localeCompare(right.expiration) || left.symbol.localeCompare(right.symbol) || left.strike - right.strike);
    return withEntitledCacheHeaders(NextResponse.json({ data: { items }, error: null }), tier);
  } catch {
    return withEntitledCacheHeaders(NextResponse.json({ data: null, error: { code: 'positions-unavailable' } }, { status: 503 }), tier);
  }
}

export const GET = watchRoute('simulations', getHandler);
