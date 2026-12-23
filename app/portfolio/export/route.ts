import { createClient } from '@/src/lib/supabase/server';
import { PortfolioRepository } from '@/src/lib/portfolio/repository';
import { buildLedgerCsv } from '@/src/lib/portfolio/csv-export';

/*
 * GET /portfolio/export[?portfolio=<id>] — the signed-in owner's ledger as CSV.
 *
 * Reads through the same RLS-scoped client every portfolio page uses, so it can
 * only ever return the caller's own rows; an id that is not theirs simply finds
 * nothing. Never cached: it is personal data and it changes with every trade.
 */
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(request: Request): Promise<Response> {
  const client = await createClient();
  if (!client) return new Response('Service unavailable', { status: 503, headers: NO_STORE });
  const { data: { user } } = await client.auth.getUser();
  if (!user) return new Response('Sign in required', { status: 401, headers: NO_STORE });

  const repository = new PortfolioRepository(client);
  const [portfolios, timeZone] = await Promise.all([repository.getAll(), repository.getTimeZone()]);
  const requested = new URL(request.url).searchParams.get('portfolio');
  const chosen = requested ? portfolios.filter((portfolio) => portfolio.id === requested) : portfolios;
  if (requested && chosen.length === 0) return new Response('Portfolio not found', { status: 404, headers: NO_STORE });

  const csv = buildLedgerCsv({
    transactions: chosen.flatMap((portfolio) => portfolio.transactions),
    portfolioNames: Object.fromEntries(portfolios.map((portfolio) => [portfolio.id, portfolio.name])),
    timeZone,
  });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      ...NO_STORE,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="portkheaw-ledger-${stamp}.csv"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
