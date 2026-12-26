import { Suspense } from 'react';
import { z } from 'zod';
import { hideDataSources } from '@/src/lib/market-data/public-source';
import Header from '@/src/components/layout/Header';
import { WatchlistClient } from '@/src/components/watchlist/WatchlistClient';
import { WatchlistV2Client } from '@/src/components/watchlist/WatchlistV2Client';
import { WhatChangedCard } from '@/src/components/watchlist/WhatChangedCard';
import { createClient } from '@/src/lib/supabase/server';
import { WatchlistRepository } from '@/src/lib/watchlist/repository';
import type { WatchlistQuote } from '@/src/lib/watchlist/types';
import { getInstrumentPresentationMetadata } from '@/src/lib/instruments/presentation';
import { loadDayLines, loadOverviewPrice, mapWithConcurrency } from '@/src/lib/overview/service';
import { loadUpcomingEarnings, UPCOMING_EARNINGS_SYMBOL_LIMIT, upcomingEarningsSymbols } from '@/src/lib/upcoming/service';
import { recordBetaFunnelEvent } from '@/src/lib/beta/beta-server';
import { watchlistV2Enabled } from '@/src/config/features';
import { WHAT_CHANGED_LIMIT } from '@/src/lib/watchlist/what-changed';
import { resolvePageEntitlement } from '@/src/lib/subscription/page-entitlement';
import { loadValueBands } from '@/src/lib/valuation/bands';
import { loadWatchlistPage } from '@/src/lib/watchlist/service';
import { loadWatchlistChoices } from '@/src/lib/watchlist/choices';
import type { WhatChangedSection } from '@/src/lib/watchlist/what-changed-service';

const unavailable: WatchlistQuote = {
  quote: null,
  freshness: { status: 'unavailable', asOf: null, maxAgeSeconds: null },
};

/** Renders nothing when the section is off, and nothing on a quiet day. */
async function WhatChanged({ section }: { section: Promise<WhatChangedSection | null> }) {
  const changed = await section;
  return changed && (
    <WhatChangedCard
      items={changed.items}
      session={changed.session}
      sessionDate={changed.sessionDate}
      limit={WHAT_CHANGED_LIMIT}
    />
  );
}

export default async function WatchlistPage({
  searchParams,
}: {
  searchParams: Promise<{ list?: string }>;
}) {
  const client = await createClient();
  if (!client) return null;
  const repository = new WatchlistRepository(client);
  void recordBetaFunnelEvent({ event: 'feature_used', featureKey: 'watchlist' }).catch(() => {});

  /*
   * The flag decides which SCREEN is rendered, and it decides it here rather
   * than inside a component. The two versions load different things — v2 runs
   * the signal engine per symbol and reads the captured closes — so a branch
   * further down would pay for both and show one.
   */
  if (watchlistV2Enabled()) {
    const requested = z.string().uuid().safeParse((await searchParams).list).data ?? null;
    const [choices, homeListId, watchlist, entitlement] = await Promise.all([
      loadWatchlistChoices(client),
      repository.ensureDefault(),
      repository.getForRequest(requested),
      resolvePageEntitlement(),
    ]);
    const symbols = watchlist.items.map((item) => item.symbol);
    const lines = loadDayLines(symbols).catch(() => ({}));
    const bands = loadValueBands(symbols);
    const view = await loadWatchlistPage({
      client,
      watchlist,
      tier: entitlement.effectiveAccessTier,
    });
    return (
      <div className="min-w-0">
        <Header title="รายการติดตาม" subtitle="ติดตามหุ้นที่คุณสนใจ พร้อมราคาและแนวโน้มล่าสุด" />
        <div className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-8">
          <WatchlistV2Client
            key={watchlist.id}
            watchlist={{ id: watchlist.id, name: watchlist.name, order: watchlist.order }}
            choices={choices}
            homeListId={homeListId}
            rows={view.rows}
            showsTrend={view.showsTrend}
            showsEarnings={symbols.length <= UPCOMING_EARNINGS_SYMBOL_LIMIT}
            signals={view.signals}
            lines={lines}
            bands={bands}
          />
          {/*
            Below the rows: it arrives late, and above them it would push the list down.
            Keyed by the list, or switching lists would wait for it before showing any row.
          */}
          <Suspense key={`changed-${watchlist.id}`} fallback={null}>
            <WhatChanged section={view.whatChanged} />
          </Suspense>
        </div>
      </div>
    );
  }

  const watchlist = await repository.getDefault();
  const metadata = await getInstrumentPresentationMetadata(
    watchlist.items.map((item) => item.symbol),
  );
  const entries = await mapWithConcurrency(watchlist.items, 4, async (item) => {
    const result = await loadOverviewPrice(metadata.get(item.symbol)!);
    const value = result.display;
    if (value.price === null) return [item.symbol, unavailable] as const;
    return [item.symbol, {
      quote: {
        symbol: item.symbol,
        currency: value.currency,
        price: value.price,
        open: null,
        high: null,
        low: null,
        previousClose: value.change === null ? null : value.price - value.change,
        regularClose: value.price,
        previousRegularClose: value.change === null ? null : value.price - value.change,
        change: value.change,
        changePercent: value.changePercent,
        volume: null,
        latestTradingDay: value.tradingDate,
        quoteTimestamp: value.asOf,
        session: value.session === 'PRE' ? 'pre-market'
          : value.session === 'REGULAR' ? 'regular'
            : value.session === 'POST' ? 'after-hours' : 'closed',
      },
      freshness: value.freshness ?? unavailable.freshness,
    }] as const;
  });

  /*
   * The same capped, deadlined, twelve-hour-cached calendar loader Home uses.
   * A reader arriving from Home usually pays nothing for it, and a symbol the
   * calendar cannot answer for simply carries no earnings note.
   */
  const schedules = await loadUpcomingEarnings(
    upcomingEarningsSymbols([], watchlist.items.map((item) => item.symbol)),
  );
  const earningsDays = Object.fromEntries(schedules
    .filter((schedule) => schedule.status === 'available')
    .map((schedule) => [schedule.symbol, schedule.daysToEarnings]));

  return (
    <div className="min-w-0">
      <Header title="รายการติดตาม" subtitle="ติดตามหุ้นที่คุณสนใจ พร้อมราคาและสถานะข้อมูลล่าสุด" />
      <div className="mx-auto w-full max-w-5xl p-4 md:p-8">
        <WatchlistClient
          watchlist={watchlist}
          initialQuotes={hideDataSources(Object.fromEntries(entries))}
          initialInstruments={Object.fromEntries(
            [...metadata].map(([symbol, instrument]) => [
              symbol,
              {
                companyName: instrument.companyName,
                logoUrl: instrument.logoUrl,
              },
            ]),
          )}
          earningsDays={earningsDays}
          renderedAt={new Date().toISOString()}
        />
      </div>
    </div>
  );
}
