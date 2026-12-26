import { hideDataSources } from '@/src/lib/market-data/public-source';
import { notFound } from 'next/navigation';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { getFxRate } from '@/src/lib/market-data/fx/service';
import { createClient } from '@/src/lib/supabase/server';
import { loadWatchlistChoices } from '@/src/lib/watchlist/choices';
import { StockDetailClient } from '@/src/components/stock/StockDetailClient';
import { loadEntitledMarketSignal } from '@/src/lib/analytics/market-signal/entitled-service';
import { isEarningsDateConfirmed, loadEarningsDateNotice } from '@/src/lib/analytics/earnings/confirmation';
import { loadEarningsSchedule } from '@/src/lib/analytics/earnings/service';
import { recordBetaFunnelEvent } from '@/src/lib/beta/beta-server';
import { isUnknownSymbol, loadStockDetailGatewaySnapshot } from '@/src/lib/stock-detail/gateway-snapshot';
import { liveGatewayAvailable } from '@/src/lib/stock-detail/live-gateway';
import { loadKeyFigures } from '@/src/lib/stock-detail/key-figures';
import { loadDailyZones } from '@/src/lib/stock-detail/daily-zones';
import { AlertsRepository } from '@/src/lib/alerts/repository';
import { countActiveAlerts } from '@/src/lib/stock-context/alert-count';
import { loadMiniChart } from '@/src/lib/stock-detail/mini-chart';
import { within } from '@/src/lib/stock-detail/within';
import { marketDataGatewayConfigured } from '@/src/lib/market-data/gateway/service';
import { getInstrumentPresentationMetadata } from '@/src/lib/instruments/presentation';
import { resolvePageEntitlement } from '@/src/lib/subscription/page-entitlement';
import { MarketInstrumentPage } from '@/src/components/market/MarketInstrumentPage';
import { loadBoardItem } from '@/src/lib/market-overview/board';
import { boardInstrument } from '@/src/lib/market-overview/board-catalog';
import { commodityMarketAsset, continuousMarketAsset } from '@/src/lib/overview/market-assets';
import { resolveAssetPresentationPolicy } from '@/src/lib/stock-detail/profile-presentation';
import {
  advancedChartTypesEnabled,
  extendedIndicatorsEnabled,
  supportResistanceEnabled,
  technicalIndicatorsEnabled,
} from '@/src/config/features';

/** Alerts the reader has switched on for this stock; 0 when signed out, `null` when unread. */
async function loadActiveAlertCount(symbol: string): Promise<number | null> {
  const client = await createClient();
  const user = client ? (await client.auth.getUser()).data.user : null;
  if (!client || !user) return 0;
  return within(new AlertsRepository(client, user.id).list().then((alerts) => countActiveAlerts(symbol, alerts)), 2_500);
}

export default async function StockDetailPage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const rawSymbol = decodeURIComponent((await params).symbol);
  const parsed = symbolSchema.safeParse(rawSymbol);
  if (!parsed.success) notFound();
  const symbol = parsed.data;
  const market = boardInstrument(symbol);
  // An index, a yield or a currency: no company, no watchlist row, no options.
  if (market?.ownPage) return <MarketInstrumentPage instrument={market} />;
  const entitlement = await resolvePageEntitlement();

  /*
   * Which capability pays for this page's technical signal, resolved BEFORE the
   * loads so the signal can still be fetched in parallel with everything else.
   *
   * `commodityMarketAsset` is not a second classification: it is the very
   * registry `loadStockDetailGatewaySnapshot` routes on a few lines below, and a
   * contract is the only instrument whose signal is sold on a different row
   * (Pro, not Elite). Everything else — resolved or not yet resolved — falls to
   * the equity default, which is what it already was. Waiting for the snapshot's
   * own `assetType` instead would serialise two round trips on every stock page
   * to learn something a synchronous lookup already knows.
   */
  const signalCapability = resolveAssetPresentationPolicy(
    commodityMarketAsset(symbol) ? 'commodity' : null,
  ).technicalOutlookCapability;

  const [
    marketResult,
    fxResult,
    watchResult,
    signalResult,
    instrumentMetadataResult,
    earningsResult,
    marketItemResult,
    earningsNoticeResult,
    keyFiguresResult,
    miniChartResult,
    liveGatewayResult,
    dailyZonesResult,
    alertCountResult,
  ] = await Promise.allSettled([
    loadStockDetailGatewaySnapshot(symbol),
    getFxRate('USD', 'THB'),
    createClient().then(loadWatchlistChoices),
    loadEntitledMarketSignal(symbol, entitlement.effectiveAccessTier, signalCapability),
    getInstrumentPresentationMetadata([symbol]),
    /*
     * The same calendar service the Options Signal engine reads, on the same
     * twelve-hour cache — one symbol, resolved beside everything else this page
     * already loads. A refusal or an outage resolves to the service's own typed
     * unavailable state, which the summary card renders as no row at all.
     */
    loadEarningsSchedule(symbol),
    market ? loadBoardItem(market) : null,
    // Only decides whether the date above is labelled "(คาดการณ์)".
    market ? null : loadEarningsDateNotice(symbol),
    // P/E, EPS and dividends describe a share or a fund, never a coin or a contract.
    continuousMarketAsset(symbol) || commodityMarketAsset(symbol) ? null : loadKeyFigures(symbol),
    // The markets ตลาดวันนี้ shows bring their own chart to this page.
    market ? null : loadMiniChart(symbol),
    liveGatewayAvailable(),
    loadDailyZones(symbol),
    loadActiveAlertCount(symbol),
  ]);

  if (marketResult.status === 'rejected') {
    throw marketResult.reason;
  }
  // Before the page draws, so a mistyped symbol never joins the recent stocks either.
  if (await isUnknownSymbol(marketResult.value)) notFound();
  // Props of a client component are printed into the HTML.
  const snapshot = hideDataSources(marketResult.value);
  const canonicalSymbol = snapshot.instrument.canonicalSymbol;

  /*
   * "Did anybody read about a stock today?" — and deliberately not "which one".
   * The event carries no symbol: the product question is whether this surface is
   * used, and recording what a reader is interested in would answer a question
   * nobody asked with data nobody needs.
   */
  void recordBetaFunnelEvent({ event: 'stock_detail_viewed' }).catch(() => {});

  return (
    <StockDetailClient
      symbol={canonicalSymbol}
      quoteResource={snapshot.quote}
      profileResource={snapshot.profile}
      overviewResource={snapshot.overview}
      instrumentName={snapshot.instrument.name}
      instrumentCurrency={snapshot.instrument.currency}
      instrumentExchange={snapshot.instrument.exchange}
      instrumentLogoUrl={instrumentMetadataResult.status === 'fulfilled'
        ? instrumentMetadataResult.value.get(canonicalSymbol)?.logoUrl
          ?? snapshot.profile.data?.logoUrl
          ?? null
        : null}
      // Same already-resolved metadata as the logo above — no extra request.
      instrumentAssetType={snapshot.instrument.assetType}
      initialHistory={snapshot.history}
      fxQuote={fxResult.status === 'fulfilled' ? hideDataSources(fxResult.value.quote) : null}
      evaluatedAt={new Date().toISOString()}
      extendedQuote={snapshot.extendedQuote}
      providerConfigured={snapshot.instrument.assetType === 'crypto' || marketDataGatewayConfigured()}
      liveGatewayAvailable={liveGatewayResult.status !== 'fulfilled' || liveGatewayResult.value}
      watchlists={watchResult.status === 'fulfilled' ? watchResult.value : { lists: [], multiple: false }}
      technicalIndicatorsEnabled={technicalIndicatorsEnabled()}
      advancedChartTypesEnabled={advancedChartTypesEnabled()}
      extendedIndicatorsEnabled={extendedIndicatorsEnabled()}
      supportResistanceEnabled={supportResistanceEnabled()}
      marketSignal={signalResult.status === 'fulfilled' ? hideDataSources(signalResult.value) : null}
      marketItem={marketItemResult.status === 'fulfilled' ? hideDataSources(marketItemResult.value) : null}
      keyFigures={keyFiguresResult.status === 'fulfilled' ? hideDataSources(keyFiguresResult.value) : null}
      miniChart={miniChartResult.status === 'fulfilled' ? miniChartResult.value : null}
      dailyZones={dailyZonesResult.status === 'fulfilled' ? dailyZonesResult.value : null}
      activeAlerts={alertCountResult.status === 'fulfilled' ? alertCountResult.value : null}
      earningsConfirmed={earningsResult.status === 'fulfilled'
        && earningsResult.value.status === 'available'
        && isEarningsDateConfirmed(
          earningsResult.value.reportDate,
          earningsNoticeResult.status === 'fulfilled' ? earningsNoticeResult.value : null,
        )}
      earnings={earningsResult.status === 'fulfilled' ? hideDataSources(earningsResult.value) : null}
    />
  );
}
