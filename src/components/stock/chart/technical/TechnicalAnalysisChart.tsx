'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UTCTimestamp } from 'lightweight-charts';
import type { CandleInterval, CandleRange, CandleSession } from '@/src/lib/market-data/candles/contracts';
import {
  normalizeCanonicalBars,
  finalizedBars,
  type CanonicalBar,
  type CanonicalBarInput,
} from '@/src/lib/analytics/canonical-bars';
import {
  MACD_FAST,
  MACD_SIGNAL,
  MACD_SLOW,
  RSI_PERIOD,
  emaSeries,
  macdSeries,
  rsiSeries,
} from '@/src/lib/analytics/chart-indicators';
import {
  buildZoneTradePlan,
  classifySupplyDemandZones,
  detectSupplyDemandZones,
  type ZoneConfluenceInput,
} from '@/src/lib/analytics/supply-demand';
import {
  calculateVisibleRangeVolumeProfile,
  type VisibleRangeVolumeProfile,
  type VrvpInputCandle,
} from '@/src/lib/analytics/institutional-sr/visible-range-profile';
import { buildInstitutionalOverlaySpec } from '@/src/lib/analytics/institutional-sr/overlay-spec';
import { buildOptionsSrOverlay } from '@/src/lib/analytics/options-sr';
import type { ChartPreferences } from '@/src/lib/analytics/timeframe';
import { intervalOption, rangeOption } from '@/src/lib/analytics/timeframe';
import type { PriceAdjustmentMeta } from '@/src/lib/analytics/price-adjustment';
import { MarketTracer } from '@/src/lib/market-data/realtime';
import { mergeLiveCandleIntoBars } from '../../live-candle-bridge';
import type { CanonicalLiveUpdateSink } from '../../useMarketSource';
import { useOptionsSupportResistance } from '../useOptionsSupportResistance';
import { useChartThemeColors } from '../useChartThemeColors';
import { usePriceDisplay } from '../../price-display';
import { formatPrice } from '@/src/utils/format';
import { useEntitlement } from '@/src/components/subscription/EntitlementProvider';
import { buildPriceLineSpecs } from './level-lines';
import { ChartToolbar, type ToolbarToggleKey } from './ChartToolbar';
import { OptionsLevelsPanel } from './OptionsLevelsPanel';
import { ChartReadout, type ReadoutStudy } from './ChartReadout';
import { ChartAttribution } from '../ChartAttribution';
import { TechnicalChartHost, type ChartPriceLineSpec, type CompareLineSpec, type EmaLineSpec, type VisibleLogicalRange } from './TechnicalChartHost';
import { SupportResistancePanel, toSupplyDemandRow, type SupplyDemandRow } from './SupportResistancePanel';
import { buildPlanOverlay, buildZoneOverlay } from './zone-overlay';
import { BENCHMARK_COLORS, ChartCompare, type CompareReading } from './ChartCompare';
import { ChartNewsPanel } from './ChartNewsPanel';
import { COST_LINE_COLOR, MyCostLine } from './MyCostLine';
import { useBenchmarks } from './useBenchmarks';
import { useChartNews } from './useChartNews';
import { useStockContext } from './useStockContext';
import { compareWithBenchmark, type Benchmark } from '@/src/lib/analytics/benchmark-compare';
import { chartSummary } from '@/src/lib/analytics/chart-summary';
import { usePortfolioPrivacy } from '@/src/hooks/usePortfolioPrivacy';
import { pinNear, pinNews } from '@/src/lib/news/chart-days';
import { resultAt } from '@/src/lib/portfolio/cost-line';
import { scalePlan, scaleRow } from './price-scale';

const chartTracer = new MarketTracer();

const EMA_STYLES = [
  { key: 'ema20', period: 20, color: '#f59e0b', label: 'EMA 20' },
  { key: 'ema50', period: 50, color: '#38bdf8', label: 'EMA 50' },
  { key: 'ema100', period: 100, color: '#a78bfa', label: 'EMA 100' },
  { key: 'ema200', period: 200, color: '#f472b6', label: 'EMA 200' },
] as const;

/** The zone basis is the displayed interval: zones and candles share one timeline. */
function zoneBasisLabel(interval: CandleInterval): string {
  if (interval === '1D') return 'D1';
  if (interval === 'Week') return 'W1';
  return interval;
}

export interface TechnicalAnalysisChartProps {
  symbol: string;
  interval: CandleInterval;
  range: CandleRange;
  prices: readonly CanonicalBarInput[];
  datasetKey: string;
  currentPrice?: number | null;
  /** Human-readable provenance of the accepted price, shown on the S/R panel. */
  priceProvenance?: string | null;
  priceAdjustment: PriceAdjustmentMeta;
  currency: string;
  pricePrecision?: number;
  preferences: ChartPreferences;
  onSelectInterval(interval: CandleInterval): void;
  onSelectRange(range: CandleRange): void;
  onToggleFavoriteInterval(interval: CandleInterval): void;
  onToggleFavoriteRange(range: CandleRange): void;
  onChartType(type: ChartPreferences['chartType']): void;
  onToggle(key: ToolbarToggleKey): void;
  /**
   * Whether options are LISTED on this instrument at all — the instrument's own
   * classification, not an entitlement and not a loading state.
   *
   * Defaults true so every existing equity/ETF caller is unchanged. False for
   * the kinds nothing writes contracts on: the toolbar toggle and the whole
   * Options section disappear rather than sitting there as a control whose only
   * possible answer is "ไม่มีข้อมูล".
   */
  optionsAvailable?: boolean;
  /**
   * True for a US-listed stock or ETF. News days follow the New York session, and
   * SPY/QQQ, the ledger and price alerts all speak about the same instruments, so
   * everything that needs those is off for anything else.
   */
  usEquity?: boolean;
  /** What the candles were requested with, so a benchmark is asked for the same way. */
  session?: CandleSession;
  adjusted?: boolean;
  liveUpdateSinkRef?: { current: CanonicalLiveUpdateSink | null };
}

function toVrvpCandles(bars: readonly CanonicalBar[]): VrvpInputCandle[] {
  return bars.map((bar) => ({
    date: new Date(bar.time * 1_000).toISOString(),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
}

function sliceVisible(bars: readonly CanonicalBar[], range: VisibleLogicalRange | null): CanonicalBar[] {
  if (!range || !bars.length) return [...bars];
  const from = Math.max(0, Math.floor(range.from));
  const to = Math.min(bars.length - 1, Math.ceil(range.to));
  return from <= to ? bars.slice(from, to + 1) : [...bars];
}

/**
 * Stock Detail → Chart: the technical analysis surface.
 *
 * One canonical bar array feeds every consumer here — the drawn candles, the
 * volume histogram, EMA/RSI/MACD, the visible-range volume profile and the S/R
 * touch/hold/break statistics. Every toggle on the toolbar is a pure
 * re-derivation of those bars, so nothing but a genuine interval/range change
 * ever reaches the network.
 */
export function TechnicalAnalysisChart({
  symbol,
  interval,
  range,
  prices,
  datasetKey,
  currentPrice,
  priceProvenance,
  priceAdjustment,
  currency,
  pricePrecision = 2,
  preferences,
  onSelectInterval,
  onSelectRange,
  onToggleFavoriteInterval,
  onToggleFavoriteRange,
  onChartType,
  onToggle,
  optionsAvailable = true,
  usEquity = false,
  session = 'regular',
  adjusted = false,
  liveUpdateSinkRef,
}: TechnicalAnalysisChartProps) {
  const { can } = useEntitlement();
  // The page's USD/THB choice. Everything is still calculated in the bars' own
  // currency; only what is written on screen is converted.
  const { scale: priceScale } = usePriceDisplay(null);
  const shownCurrency = priceScale === 1 ? currency : '฿';
  const shown = (value: number) => formatPrice(value * priceScale, { precision: pricePrecision });
  const [visibleRange, setVisibleRange] = useState<VisibleLogicalRange | null>(null);
  const [pointedTime, setPointedTime] = useState<number | null>(null);
  const [highlightedZone, setHighlightedZone] = useState<string | null>(null);
  const [planOnChart, setPlanOnChart] = useState(false);
  const [pinTime, setPinTime] = useState<number | null>(null);
  const [benchmarks, setBenchmarks] = useState<Benchmark[]>([]);
  const [actions, setActions] = useState<{ reset: () => void; fit: () => void } | null>(null);
  // The live sink folds ticks into a bar array the React tree also owns, so the
  // component keeps its own live copy rather than mutating props. The copy is
  // tagged with the dataset it belongs to: a selection change makes the previous
  // dataset's live bars simply stop matching, with no reset effect needed.
  const [live, setLive] = useState<{ key: string; bars: CanonicalBar[] } | null>(null);

  // ── Canonical OHLCV: the single source of truth ────────────────────────────
  const historyBars = useMemo(() => normalizeCanonicalBars(prices), [prices]);
  const bars = live?.key === datasetKey ? live.bars : historyBars;
  const analysisBars = useMemo(() => finalizedBars(bars), [bars]);

  const acceptedPrice = currentPrice != null && Number.isFinite(currentPrice)
    ? currentPrice
    : bars.at(-1)?.close ?? null;

  // ── Indicators: memoized on the dataset + settings only ────────────────────
  const emaLines = useMemo<EmaLineSpec[]>(() => EMA_STYLES.flatMap((style) => {
    if (!preferences[style.key]) return [];
    const series = emaSeries(bars, style.period);
    if (series.status !== 'available') return [];
    return [{ id: style.key, label: style.label, color: style.color, points: series.points }];
  }), [bars, preferences]);

  const rsi = useMemo(() => {
    if (!preferences.rsi) return null;
    const series = rsiSeries(bars, RSI_PERIOD);
    return series.status === 'available' ? { points: series.points } : null;
  }, [bars, preferences.rsi]);
  const rsiUnavailable = useMemo(() => {
    if (!preferences.rsi) return null;
    const series = rsiSeries(bars, RSI_PERIOD);
    return series.status === 'unavailable' ? series.reason : null;
  }, [bars, preferences.rsi]);

  const macd = useMemo(() => {
    if (!preferences.macd) return null;
    const series = macdSeries(bars, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    return series.status === 'available' ? { points: series.points } : null;
  }, [bars, preferences.macd]);
  const macdUnavailable = useMemo(() => {
    if (!preferences.macd) return null;
    const series = macdSeries(bars, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    return series.status === 'unavailable' ? series.reason : null;
  }, [bars, preferences.macd]);

  // Every study's value belongs to the bar being read, so all of them are printed
  // in the strip above the chart and none of them over the candles.
  const studies = useMemo<ReadoutStudy[]>(() => [
    ...emaLines.map((line) => ({
      ...line, precision: pricePrecision, points: line.points.map((point) => ({ time: point.time, value: point.value * priceScale })),
    })),
    ...(rsi ? [{ id: 'rsi', label: 'RSI 14', color: '#2dd4bf', precision: 1, points: rsi.points }] : []),
    ...(macd ? [
      { id: 'macd', label: 'MACD', color: '#fb7185', precision: 2, points: macd.points.map((point) => ({ time: point.time, value: point.macd })) },
      { id: 'macd-signal', label: 'Signal', color: '#facc15', precision: 2, points: macd.points.flatMap((point) => (point.signal == null ? [] : [{ time: point.time, value: point.signal }])) },
    ] : []),
  ], [emaLines, rsi, macd, pricePrecision, priceScale]);

  const summary = useMemo(() => chartSummary(bars, acceptedPrice), [bars, acceptedPrice]);

  // ── The reader's own cost and alerts ───────────────────────────────────────
  const { visible: moneyVisible } = usePortfolioPrivacy();
  const { position: ownPosition, zoneAlerts } = useStockContext(symbol, usEquity);
  // The ledger's cost is in US dollars; on any other scale the line would lie.
  const position = currency === '$' ? ownPosition : null;
  const heldCost = position?.status === 'held' && moneyVisible ? position : null;

  // ── News pins ──────────────────────────────────────────────────────────────
  // Keyed on the settled bars: a live tick must not regroup two hundred stories.
  const news = useChartNews(symbol, usEquity);
  const pins = useMemo(() => pinNews(news.articles, historyBars, interval), [news.articles, historyBars, interval]);
  const selectedPin = pins.find((pin) => pin.time === pinTime) ?? null;
  const onTapBar = useCallback((time: number | null) => {
    // A finger is wider than a bar, so the next bar over counts too.
    setPinTime(time == null ? null : pinNear(pins, historyBars, time, 1)?.time ?? null);
  }, [pins, historyBars]);

  // ── SPY / QQQ, re-based on the first bar in view ───────────────────────────
  const { entryOf, retry: retryBenchmark } = useBenchmarks(
    benchmarks,
    `interval=${interval}&range=${range}&adjusted=${adjusted}&session=${session}`,
  );
  // Whole bars only, so a pan within one bar redraws nothing.
  const firstVisible = visibleRange ? Math.max(0, Math.ceil(visibleRange.from)) : null;
  const lastVisible = visibleRange ? Math.floor(visibleRange.to) : null;
  const comparisons = useMemo(() => benchmarks.map((benchmark) => {
    const entry = entryOf(benchmark);
    if (typeof entry === 'string') return { benchmark, state: entry, result: null };
    const result = compareWithBenchmark(bars, entry, interval, firstVisible == null || lastVisible == null ? null : { from: firstVisible, to: lastVisible });
    return { benchmark, state: result ? 'ready' as const : 'no-overlap' as const, result };
  }), [benchmarks, entryOf, bars, interval, firstVisible, lastVisible]);
  const compareLines = useMemo<CompareLineSpec[]>(() => comparisons.flatMap(({ benchmark, result }) => (
    result ? [{ id: benchmark, color: BENCHMARK_COLORS[benchmark], points: result.points }] : []
  )), [comparisons]);
  const compareReadings: CompareReading[] = comparisons.map(({ benchmark, state, result }) => ({
    symbol: benchmark, state, ...(result ? { benchmarkPct: result.benchmarkPct, stockPct: result.stockPct, from: result.from } : {}),
  }));

  // ── VPVR: visible slice of the already-loaded candles, never a fetch ────────
  // The capability gates the CALCULATION, not just the drawing: without
  // `chart.vpvr` the profile is never built, so there is no POC, VAH or VAL in
  // memory, in the DOM or in a React tree a devtools reader could open.
  const vpvrEntitled = can('chart.vpvr');
  const showVpvr = preferences.vpvr && vpvrEntitled;
  const visibleProfile = useMemo<VisibleRangeVolumeProfile | undefined>(
    () => showVpvr
      ? calculateVisibleRangeVolumeProfile(toVrvpCandles(sliceVisible(analysisBars, visibleRange)))
      : undefined,
    [showVpvr, analysisBars, visibleRange],
  );

  // ── Options-driven levels (real open interest only) ────────────────────────
  // `optionsAvailable` is the instrument gate and it comes first: with it false
  // the hook is never enabled, so an instrument with no listed contracts issues
  // zero expiration and zero chain requests no matter what the toggle remembers
  // from the last equity the reader looked at.
  const optionsTicker = symbol.trim().length > 0 && optionsAvailable;
  const optionsSr = useOptionsSupportResistance({
    symbol,
    acceptedPrice,
    enabled: preferences.options && optionsTicker,
    active: true,
  });
  const optionsOverlay = useMemo(
    () => buildOptionsSrOverlay(optionsSr.result, preferences.options && optionsTicker),
    [optionsSr.result, preferences.options, optionsTicker],
  );

  // ── Supply / Demand zones over the displayed finalized bars ────────────────
  // Geometry and touch history depend on the bars only, so a live tick or a
  // pan never rebuilds them; the role (supply/demand/active), the flip tag and
  // the confluence score are re-derived from the accepted price every time.
  const zoneDetection = useMemo(
    () => detectSupplyDemandZones(analysisBars.map((bar) => ({
      time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
    }))),
    [analysisBars],
  );
  // Confluence uses only what this surface already has: the visible VPVR when
  // the reader has it on, and the Options walls when that section is loaded.
  const zoneConfluence = useMemo<ZoneConfluenceInput>(() => {
    const options = optionsSr.result;
    return {
      volumeProfile: visibleProfile?.status === 'available'
        ? { poc: visibleProfile.poc, hvn: visibleProfile.hvn }
        : null,
      optionWalls: preferences.options && optionsTicker && options?.status === 'available'
        ? { callWall: options.callWall?.price ?? null, putWall: options.putWall?.price ?? null, maxPain: options.maxPain?.price ?? null }
        : null,
    };
  }, [visibleProfile, optionsSr.result, preferences.options, optionsTicker]);
  const zoneResult = useMemo(
    () => classifySupplyDemandZones(zoneDetection, acceptedPrice, zoneConfluence),
    [zoneDetection, acceptedPrice, zoneConfluence],
  );
  const zones = useMemo(() => (zoneResult.status === 'available' ? zoneResult.zones : []), [zoneResult]);

  // S/R Context — score, touch/hold/break and confluence tags — is the Pro half
  // of this panel. Without `chart.sr.context` the rows and chart labels carry
  // only each zone's range, role and distance; nothing withheld reaches the DOM.
  const contextEntitled = can('chart.sr.context');
  const srRows = useMemo<SupplyDemandRow[]>(
    () => zones.map((zone) => toSupplyDemandRow(zone, contextEntitled)),
    [zones, contextEntitled],
  );
  // The long plan (entry at Demand, stop below it, targets at Supply) is S/R
  // Context too: without the capability it is neither computed nor drawn.
  const zonePlan = useMemo(
    () => (contextEntitled && zoneResult.status === 'available' && acceptedPrice != null
      ? buildZoneTradePlan(zoneResult.zones, acceptedPrice, zoneResult.atr)
      : null),
    [contextEntitled, zoneResult, acceptedPrice],
  );
  // A highlight that no longer names a drawn zone simply stops applying.
  const highlightedZoneId = zones.some((zone) => zone.id === highlightedZone) ? highlightedZone : null;

  // ── Overlays and price lines ───────────────────────────────────────────────
  // Level and accepted-price colours come from the live appearance: the canvas
  // needs literal values, and the light tokens are much darker than the dark ones.
  const themeColors = useChartThemeColors();
  const zoneOverlay = useMemo(() => (preferences.supportResistance
    ? buildZoneOverlay({ zones, highlightedId: highlightedZoneId, precision: pricePrecision, scale: priceScale, colors: themeColors, showWeakness: contextEntitled })
    : { bands: [], labels: [] }), [preferences.supportResistance, zones, highlightedZoneId, pricePrecision, priceScale, themeColors, contextEntitled]);

  const planLines = useMemo(
    () => (planOnChart && preferences.supportResistance ? buildPlanOverlay(zonePlan, { precision: pricePrecision, scale: priceScale, colors: themeColors }) : []),
    [planOnChart, preferences.supportResistance, zonePlan, pricePrecision, priceScale, themeColors],
  );
  const costLines = useMemo(() => {
    if (!heldCost) return [];
    const percent = acceptedPrice == null ? null : resultAt(acceptedPrice, heldCost).percent;
    const change = percent == null ? '' : ` (${percent > 0 ? '+' : ''}${percent.toFixed(1)}%)`;
    return [{
      id: 'cost', price: heldCost.averageCost, color: COST_LINE_COLOR, dashed: false, side: 'left' as const,
      label: `ต้นทุน ${formatPrice(heldCost.averageCost * priceScale, { precision: pricePrecision })}${change}`,
    }];
  }, [heldCost, acceptedPrice, pricePrecision, priceScale]);
  const overlaySpec = useMemo(() => {
    const base = buildInstitutionalOverlaySpec({
      showZones: false,
      profile: visibleProfile,
      showVolumeProfile: showVpvr,
      showAnchoredVwap: false,
      showVolumeProfileHistogram: showVpvr,
    });
    return {
      // Zone boxes first so the Options wall lines paint over them.
      bands: [...zoneOverlay.bands, ...base.bands, ...optionsOverlay.bands],
      lines: [...base.lines, ...optionsOverlay.lines, ...zoneOverlay.labels, ...planLines, ...costLines],
      ...(base.histogram ? { histogram: base.histogram } : {}),
    };
  }, [visibleProfile, showVpvr, optionsOverlay, zoneOverlay, planLines, costLines]);

  // Only the accepted price is a price line now; zones are boxes, not lines.
  const priceLines = useMemo<ChartPriceLineSpec[]>(() => buildPriceLineSpecs({
    acceptedPrice,
    levels: null,
    showLevels: false,
    colors: themeColors,
  }), [acceptedPrice, themeColors]);

  // ── Live tick: candle and volume always move together ──────────────────────
  useEffect(() => {
    if (!liveUpdateSinkRef) return;
    const sink: CanonicalLiveUpdateSink = (update) => {
      const candle = update.candle;
      if (!candle || update.symbol.toUpperCase() !== symbol.toUpperCase()) return;
      setLive((previous) => {
        const current = previous?.key === datasetKey ? previous.bars : historyBars;
        if (!current.length) return previous;
        const bucketInterval = interval === '1D' || interval === 'Week' ? interval : undefined;
        // A missing provider volume stays null across the bridge: coercing it to
        // 0 would invent traded size for a bucket the provider never reported.
        const bridge = current.map((bar) => ({
          date: new Date(bar.time * 1_000).toISOString(),
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: bar.volume,
          partial: bar.partial,
        }));
        const merged = mergeLiveCandleIntoBars(bridge, candle, bucketInterval);
        if (merged === bridge) return previous;
        return {
          key: datasetKey,
          bars: normalizeCanonicalBars(merged.map((bar, index) => ({
            ...bar,
            partial: index === merged.length - 1 ? !update.barFinalized : false,
          }))),
        };
      });
      const chartUpdatedAtMs = Date.now();
      chartTracer.trace({
        stage: 'chart_updated',
        symbol: update.symbol,
        price: update.price ?? candle.close,
        exchangeTimestampMs: update.observation?.exchangeTimestampMs,
        gatewayReceivedAtMs: update.observation?.gatewayReceivedAtMs,
        browserReceivedAtMs: update.observation?.browserReceivedAtMs,
        acceptedAtMs: update.observation?.acceptedAtMs,
        chartUpdatedAtMs,
        latencyMs: update.observation ? chartUpdatedAtMs - update.observation.exchangeTimestampMs : undefined,
      });
    };
    liveUpdateSinkRef.current = sink;
    return () => {
      if (liveUpdateSinkRef.current === sink) liveUpdateSinkRef.current = null;
    };
  }, [datasetKey, historyBars, interval, liveUpdateSinkRef, symbol]);

  const onVisibleRangeChange = useCallback((next: VisibleLogicalRange | null) => setVisibleRange(next), []);
  const onPointBar = useCallback((time: number | null) => setPointedTime(time), []);
  const onReady = useCallback((next: { reset: () => void; fit: () => void } | null) => setActions(next), []);

  const optionsResult = optionsSr.result;

  return (
    <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#141722]" data-testid="technical-analysis-chart">
      <ChartToolbar
        interval={interval}
        range={range}
        preferences={preferences}
        optionsAvailable={optionsTicker}
        onSelectInterval={onSelectInterval}
        onSelectRange={onSelectRange}
        onToggleFavoriteInterval={onToggleFavoriteInterval}
        onToggleFavoriteRange={onToggleFavoriteRange}
        onChartType={onChartType}
        onToggle={onToggle}
        onResetView={() => actions?.reset()}
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#242733] px-3 py-1.5 text-[11px] text-slate-500">
        <span className="font-mono text-slate-300">{symbol}</span>
        <span>แท่ง {intervalOption(interval).label}</span>
        <span>ช่วงข้อมูล {rangeOption(range).label}</span>
        <span data-testid="price-adjustment-label">
          ราคา: {priceAdjustment.mode === 'adjusted' ? 'Adjusted' : 'Raw'} · {priceAdjustment.label}
        </span>
        <span>{bars.length.toLocaleString()} แท่ง</span>
      </div>
      {priceAdjustment.downgradeReason && (
        <p className="border-b border-[#242733] px-3 py-1.5 text-[11px] text-amber-300">{priceAdjustment.downgradeReason}</p>
      )}

      <ChartReadout
        bars={bars}
        time={pointedTime}
        interval={interval}
        precision={pricePrecision}
        scale={priceScale}
        studies={studies}
        transformed={preferences.chartType === 'heikin-ashi'}
      />
      {summary && (
        <p className="border-b border-[#242733] px-3 py-1.5 text-[11px] text-slate-300" data-testid="chart-conditions">{summary}</p>
      )}
      <MyCostLine
        position={position}
        price={acceptedPrice}
        currency={shownCurrency}
        scale={priceScale}
        visible={moneyVisible}
        adjusted={priceAdjustment.mode === 'adjusted'}
      />
      {usEquity && (
        <ChartCompare
          symbol={symbol}
          selected={benchmarks}
          readings={compareReadings}
          intraday={interval !== '1D' && interval !== 'Week' && interval !== 'Month'}
          onToggle={(item) => setBenchmarks((current) => (current.includes(item) ? current.filter((other) => other !== item) : [...current, item]))}
          onRetry={retryBenchmark}
        />
      )}

      <div className="relative">
        <TechnicalChartHost
          bars={bars}
          chartType={preferences.chartType}
          volumeVisible={preferences.volume}
          emaLines={emaLines}
          rsi={rsi}
          macd={macd}
          priceLines={priceLines}
          overlaySpec={overlaySpec}
          datasetKey={datasetKey}
          pricePrecision={pricePrecision}
          priceScale={priceScale}
          onVisibleRangeChange={onVisibleRangeChange}
          onPointBar={onPointBar}
          onTapBar={onTapBar}
          newsMarkers={pins}
          compareLines={compareLines}
          onReady={onReady}
        />
      </div>

      {/* The chart library's licence notice and link. Unconditional: the plot no
          longer carries the built-in mark, so this footer is what satisfies it. */}
      <ChartAttribution className="border-t border-[#242733] px-3 py-1.5"/>

      {usEquity && (
        <ChartNewsPanel
          status={news.status}
          pins={pins}
          selected={selectedPin}
          weekly={interval === 'Week'}
          onSelect={setPinTime}
          onRetry={news.retry}
        />
      )}

      {(rsiUnavailable || macdUnavailable) && (
        <p className="border-t border-[#242733] px-3 py-1.5 text-[11px] text-amber-300">
          {rsiUnavailable && <span>RSI: {rsiUnavailable} </span>}
          {macdUnavailable && <span>MACD: {macdUnavailable}</span>}
        </p>
      )}

      {showVpvr && visibleProfile && (
        <p className="border-t border-[#242733] px-3 py-1.5 text-[11px] text-slate-500" data-testid="vpvr-summary">
          {visibleProfile.status === 'available'
            ? `VPVR (ช่วงที่มองเห็น ${visibleProfile.candleCount} แท่ง): POC ${shownCurrency}${shown(visibleProfile.poc)} · VAH ${shownCurrency}${shown(visibleProfile.vah)} · VAL ${shownCurrency}${shown(visibleProfile.val)}`
            : `VPVR ยังใช้ไม่ได้: ${visibleProfile.reason}`}
        </p>
      )}

      {/*
        Fixed page order below the toolbar: chart → Options → แนวรับ–แนวต้าน.
        For every instrument that HAS options the section always occupies this
        slot regardless of its own state, so the order is identical on mobile and
        desktop; only its body is gated, and while it is collapsed the hook is
        disabled, so a closed section issues zero provider requests.

        `optionsAvailable` is a different question and the only thing that
        removes the slot: it says nothing lists options on this instrument, so
        there is no section to order.
      */}
      {optionsAvailable && <OptionsLevelsPanel
        chain={optionsSr.chain}
        result={optionsResult}
        loading={optionsSr.loading}
        expirations={optionsSr.expirations}
        selectedExpiration={optionsSr.selectedExpiration}
        retryAt={optionsSr.retryAt}
        currency={currency}
        expanded={preferences.options && optionsTicker}
        onToggleExpanded={() => onToggle('options')}
        onExpirationChange={optionsSr.setExpiration}
        onRetry={optionsSr.refresh}
      />}

      <SupportResistancePanel
        rows={srRows.map((row) => scaleRow(row, priceScale))}
        atr={zoneResult.status === 'available' ? zoneResult.atr * priceScale : null}
        acceptedPrice={acceptedPrice === null ? null : acceptedPrice * priceScale}
        priceLabel={priceProvenance ?? null}
        basisLabel={zoneBasisLabel(interval)}
        unavailableReason={zoneResult.status === 'unavailable' ? zoneResult.reason : null}
        methodology={zoneResult.status === 'available' ? zoneResult.methodology : null}
        currency={shownCurrency}
        contextEntitled={contextEntitled}
        highlightedId={highlightedZoneId}
        onSelectZone={setHighlightedZone}
        plan={zonePlan && scalePlan(zonePlan, priceScale)}
        planOnChart={planOnChart}
        onTogglePlanOnChart={setPlanOnChart}
        zoneAlerts={zoneAlerts}
        position={heldCost && { quantity: heldCost.quantity, averageCost: heldCost.averageCost * priceScale }}
      />
    </section>
  );
}

export type { UTCTimestamp };
export default TechnicalAnalysisChart;
