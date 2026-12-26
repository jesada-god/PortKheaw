'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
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
  fromFirstBar,
  macdSeries,
  rsiSeries,
  withWarmup,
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
import type { ChartPanelTab, ChartPreferences } from '@/src/lib/analytics/timeframe';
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
import { ChartToolbar, IndicatorToggles, type ToolbarToggleKey } from './ChartToolbar';
import { OptionsLevelsPanel } from './OptionsLevelsPanel';
import { ChartReadout, type ReadoutStudy } from './ChartReadout';
import { ChartAttribution } from '../ChartAttribution';
import { TechnicalChartHost, type CompareLineSpec, type EmaLineSpec, type VisibleLogicalRange } from './TechnicalChartHost';
import { SupportResistancePanel, toSupplyDemandRow, type SupplyDemandRow } from './SupportResistancePanel';
import { useDrawnLines } from '@/src/lib/stock-detail/drawn-lines';
import { buildDrawnLevels, buildOptionLevels, buildPlanLevels, buildZoneLevels, costLine, currentPriceLine, volumeProfileLevels, type ChartOverlay } from './chart-levels';
import { ChartPanelTabs } from './ChartPanelTabs';
import { ZoneTradePlanCard } from './ZoneTradePlanCard';
import { ZONE_BACKTEST_FINDING } from './zone-backtest';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { LockedNotice } from '@/src/components/subscription/EntitlementGate';
import { BENCHMARK_COLORS, ChartCompareReadings, type CompareReading } from './ChartCompare';
import { ChartNewsPanel } from './ChartNewsPanel';
import { MyCostLine } from './MyCostLine';
import { useBenchmarks } from './useBenchmarks';
import { useIndicatorWarmup } from './useIndicatorWarmup';
import { useChartNews } from './useChartNews';
import { useStockContext } from './useStockContext';
import { BENCHMARKS, compareWithBenchmark, type Benchmark } from '@/src/lib/analytics/benchmark-compare';
import { volumeAverageLabel } from '@/src/lib/analytics/bar-readout';
import { usePortfolioPrivacy } from '@/src/hooks/usePortfolioPrivacy';
import { pinNear, pinNews } from '@/src/lib/news/chart-days';
import { scalePlan, scaleRow } from './price-scale';

const chartTracer = new MarketTracer();

const EMA_STYLES = [
  { key: 'ema20', period: 20, color: '#f59e0b', label: 'EMA 20' },
  { key: 'ema50', period: 50, color: '#38bdf8', label: 'EMA 50' },
  { key: 'ema100', period: 100, color: '#a78bfa', label: 'EMA 100' },
  { key: 'ema200', period: 200, color: '#f472b6', label: 'EMA 200' },
] as const;

/**
 * Which bars the zones come from. On anything but one year of daily bars they are
 * other zones than the summary card at the top of the page quotes, so it says so.
 */
function zoneBasisText(interval: CandleInterval, range: CandleRange): string {
  if (interval !== '1D') return `โซนจากแท่ง${zoneBasisName(interval)} · อาจต่างจากการ์ดด้านบนที่ใช้แท่งรายวัน 1 ปี`;
  return range === '1y' ? 'โซนจากแท่งรายวัน' : `โซนจากแท่งรายวัน ช่วง ${rangeOption(range).label} · อาจต่างจากการ์ดด้านบนที่ใช้ช่วง 1 ปี`;
}

function zoneBasisName(interval: CandleInterval): string {
  if (interval === 'Week') return 'รายสัปดาห์';
  if (interval === 'Month') return 'รายเดือน';
  return intervalOption(interval).label;
}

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
  onTabChange(tab: ChartPanelTab): void;
  /** Where the data came from and how fresh it is; the line under the chart. */
  footer?: ReactNode;
  /**
   * Whether options are LISTED on this instrument at all — the instrument's own
   * classification, not an entitlement and not a loading state.
   *
   * Defaults true so every existing equity/ETF caller is unchanged. False for
   * the kinds nothing writes contracts on: the options tab disappears rather
   * than sitting there as a control whose only possible answer is "ไม่มีข้อมูล".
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
 * touch/hold/break statistics. A toggle on the toolbar is a re-derivation of
 * those bars. The one extra read is the older bars EMA, RSI and MACD start from,
 * once per interval/range, when the first of them is on.
 */
export function TechnicalAnalysisChart({
  symbol,
  interval,
  range,
  prices,
  datasetKey,
  currentPrice,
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
  onTabChange,
  footer,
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
  // Tagged with the bars and the tab it was read on: change either and it stops applying.
  const [pointed, setPointed] = useState<{ scope: string; time: number } | null>(null);
  const [pickedZone, setPickedZone] = useState<string | null>(null);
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
  // Calculated from bars older than the first candle, so each line spans the
  // whole chart; only the points on displayed candles are kept.
  const candleQuery = `interval=${interval}&range=${range}&adjusted=${adjusted}&session=${session}`;
  const olderBars = useIndicatorWarmup({
    symbol,
    interval,
    query: candleQuery,
    firstTime: historyBars[0]?.time ?? null,
    enabled: preferences.rsi || preferences.macd || EMA_STYLES.some((style) => preferences[style.key]),
  });
  const studyBars = useMemo(() => withWarmup(olderBars, bars), [olderBars, bars]);
  const emaLines = useMemo<EmaLineSpec[]>(() => EMA_STYLES.flatMap((style) => {
    if (!preferences[style.key]) return [];
    const series = emaSeries(studyBars, style.period);
    if (series.status !== 'available') return [];
    return [{ id: style.key, label: style.label, color: style.color, points: fromFirstBar(series.points, bars) }];
  }), [studyBars, bars, preferences]);

  const rsi = useMemo(() => {
    if (!preferences.rsi) return null;
    const series = rsiSeries(studyBars, RSI_PERIOD);
    return series.status === 'available' ? { points: fromFirstBar(series.points, bars) } : null;
  }, [studyBars, bars, preferences.rsi]);
  const rsiUnavailable = useMemo(() => {
    if (!preferences.rsi) return null;
    const series = rsiSeries(studyBars, RSI_PERIOD);
    return series.status === 'unavailable' ? series.reason : null;
  }, [studyBars, preferences.rsi]);

  const macd = useMemo(() => {
    if (!preferences.macd) return null;
    const series = macdSeries(studyBars, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    return series.status === 'available' ? { points: fromFirstBar(series.points, bars) } : null;
  }, [studyBars, bars, preferences.macd]);
  const macdUnavailable = useMemo(() => {
    if (!preferences.macd) return null;
    const series = macdSeries(studyBars, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    return series.status === 'unavailable' ? series.reason : null;
  }, [studyBars, preferences.macd]);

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

  // ── The reader's own cost and alerts ───────────────────────────────────────
  const { visible: moneyVisible } = usePortfolioPrivacy();
  const { position: ownPosition, zoneAlerts } = useStockContext(symbol, usEquity);
  // The ledger's cost is in US dollars; on any other scale the line would lie.
  const position = currency === '$' ? ownPosition : null;
  const heldCost = position?.status === 'held' && moneyVisible ? position : null;

  // ── News pins ──────────────────────────────────────────────────────────────
  // Keyed on the settled bars: a live tick must not regroup two hundred stories.
  const news = useChartNews(symbol, usEquity);
  // The clean chart carries no dots either, so there is nothing to tap on it.
  const clean = preferences.panelTab === 'clean';
  const pins = useMemo(() => (clean ? [] : pinNews(news, historyBars, interval)), [clean, news, historyBars, interval]);
  const selectedPin = pins.find((pin) => pin.time === pinTime) ?? null;
  const onTapBar = useCallback((time: number | null) => {
    // A finger is wider than a bar, so the next bar over counts too.
    setPinTime(time == null ? null : pinNear(pins, historyBars, time, 1)?.time ?? null);
  }, [pins, historyBars]);

  // ── SPY / QQQ, re-based on the first bar in view ───────────────────────────
  const { entryOf, retry: retryBenchmark } = useBenchmarks(
    benchmarks,
    candleQuery,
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
  // `optionsAvailable` is the instrument gate and it comes first: an instrument
  // with no listed contracts issues zero expiration and zero chain requests. For
  // the rest the chain is read whichever tab is open, because its walls are also
  // marked on the zones they fall in.
  const optionsTicker = symbol.trim().length > 0 && optionsAvailable;
  const optionsSr = useOptionsSupportResistance({ symbol, acceptedPrice, enabled: optionsTicker, active: true });
  const tab: ChartPanelTab = preferences.panelTab === 'options' && !optionsTicker ? 'zone' : preferences.panelTab;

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
  // the reader has it on, and the option walls once they are loaded.
  const zoneConfluence = useMemo<ZoneConfluenceInput>(() => {
    const options = optionsSr.result;
    return {
      volumeProfile: visibleProfile?.status === 'available'
        ? { poc: visibleProfile.poc, hvn: visibleProfile.hvn }
        : null,
      optionWalls: optionsTicker && options?.status === 'available'
        ? { callWall: options.callWall?.price ?? null, putWall: options.putWall?.price ?? null, maxPain: options.maxPain?.price ?? null }
        : null,
    };
  }, [visibleProfile, optionsSr.result, optionsTicker]);
  const zoneResult = useMemo(
    () => classifySupplyDemandZones(zoneDetection, acceptedPrice, zoneConfluence),
    [zoneDetection, acceptedPrice, zoneConfluence],
  );
  const zones = useMemo(() => (zoneResult.status === 'available' ? zoneResult.zones : []), [zoneResult]);

  // S/R Context — score, touch/hold/break and confluence tags — is the Pro half
  // of this panel. Without `chart.sr.context` the rows and chart labels carry
  // only each zone's range, role and distance; nothing withheld reaches the DOM.
  const contextEntitled = can('chart.sr.context');
  // Hold odds were measured on daily bars of US-listed names and nowhere else.
  const oddsAtr = usEquity && interval === '1D' && zoneResult.status === 'available' ? zoneResult.atr : null;
  const srRows = useMemo<SupplyDemandRow[]>(
    () => zones.map((zone) => toSupplyDemandRow(zone, contextEntitled, oddsAtr)),
    [zones, contextEntitled, oddsAtr],
  );
  // The long plan (entry at Demand, stop below it, targets at Supply) is S/R
  // Context too: without the capability it is neither computed nor drawn.
  const zonePlan = useMemo(
    () => (contextEntitled && zoneResult.status === 'available' && acceptedPrice != null
      ? buildZoneTradePlan(zoneResult.zones, acceptedPrice, zoneResult.atr)
      : null),
    [contextEntitled, zoneResult, acceptedPrice],
  );
  // A pick that no longer names a drawn zone simply stops applying.
  const selectedZone = zones.some((zone) => zone.id === pickedZone) ? pickedZone : null;

  // ── What the open tab draws ────────────────────────────────────────────────
  // The canvas needs literal colours, and the light tokens are much darker than
  // the dark ones, so they come from the live appearance.
  const themeColors = useChartThemeColors();
  const keptLines = useDrawnLines(symbol);
  const drawnLines = useMemo(() => (tab === 'options' ? keptLines : []), [tab, keptLines]);
  const overlay = useMemo<ChartOverlay>(() => {
    const text = { precision: pricePrecision, scale: priceScale };
    const zoneLevels = tab === 'zone'
      ? buildZoneLevels({ zones, selectedId: selectedZone, price: acceptedPrice, text, colors: themeColors })
      : { bands: [], lines: [] };
    const profile = buildInstitutionalOverlaySpec({
      showZones: false,
      profile: visibleProfile,
      showVolumeProfile: showVpvr,
      showAnchoredVwap: false,
      showVolumeProfileHistogram: showVpvr,
    });
    return {
      bands: zoneLevels.bands,
      lines: [
        ...zoneLevels.lines,
        ...(tab === 'plan' ? buildPlanLevels(zonePlan, text, themeColors) : []),
        ...(tab === 'options' ? buildOptionLevels(optionsSr.result, acceptedPrice, text, themeColors) : []),
        ...buildDrawnLevels(drawnLines, text, themeColors),
        ...volumeProfileLevels(profile.lines, text, themeColors),
        ...(heldCost && tab !== 'options' && tab !== 'clean' ? [costLine(heldCost.averageCost, text, themeColors)] : []),
        // Last, so nothing at the same price is painted over it.
        ...currentPriceLine(acceptedPrice, text, themeColors),
      ],
      ...(profile.histogram ? { histogram: profile.histogram } : {}),
    };
  }, [tab, zones, selectedZone, acceptedPrice, pricePrecision, priceScale, themeColors, visibleProfile, showVpvr, zonePlan, optionsSr.result, drawnLines, heldCost]);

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
  const pointScope = `${datasetKey}|${tab}`;
  const onPointBar = useCallback((time: number | null) => setPointed(time == null ? null : { scope: pointScope, time }), [pointScope]);
  const onReady = useCallback((next: { reset: () => void; fit: () => void } | null) => setActions(next), []);

  const intraday = interval !== '1D' && interval !== 'Week' && interval !== 'Month';
  const shownRows = srRows.map((row) => scaleRow(row, priceScale));
  const note = 'px-4 text-[13px] leading-relaxed text-[var(--text-secondary)]';

  return (
    <div className="space-y-4" data-testid="technical-analysis-chart">
      <MyCostLine
        position={position}
        price={acceptedPrice}
        currency={shownCurrency}
        scale={priceScale}
        visible={moneyVisible}
        adjusted={priceAdjustment.mode === 'adjusted'}
      />

      <div className="flex flex-wrap items-start gap-5">
        <section aria-label="กราฟราคา" className="min-w-0 flex-[999_1_min(560px,100%)] space-y-2.5 rounded-2xl bg-[var(--chart-bg)] pb-3 pt-3.5">
          <ChartToolbar
            interval={interval}
            range={range}
            preferences={preferences}
            benchmarks={usEquity ? BENCHMARKS.filter((item) => item !== symbol.toUpperCase()) : []}
            selectedBenchmarks={benchmarks}
            onSelectInterval={onSelectInterval}
            onSelectRange={onSelectRange}
            onToggleFavoriteInterval={onToggleFavoriteInterval}
            onToggleFavoriteRange={onToggleFavoriteRange}
            onChartType={onChartType}
            onToggle={onToggle}
            onToggleBenchmark={(item) => setBenchmarks((current) => (current.includes(item) ? current.filter((other) => other !== item) : [...current, item]))}
            onResetView={() => actions?.reset()}
          />

          <ChartReadout bars={bars} time={pointed?.scope === pointScope ? pointed.time : null} interval={interval} precision={pricePrecision} scale={priceScale} studies={studies}>
            {compareReadings.length > 0 && (
              <ChartCompareReadings symbol={symbol} readings={compareReadings} intraday={intraday} onRetry={retryBenchmark} />
            )}
          </ChartReadout>

          {preferences.chartType === 'heikin-ashi' && (
            <p className={note} data-testid="heikin-ashi-note">
              ตัวเลขเหนือกราฟเป็นราคาจริง ไม่ใช่ค่าที่แปลงเป็น Heikin-Ashi{' '}
              <button type="button" onClick={() => onChartType('candlestick')} className="relative font-medium text-[var(--accent)] underline underline-offset-2 after:absolute after:-inset-3">ใช้แท่งเทียนจริง</button>
            </p>
          )}

          <TechnicalChartHost
            bars={bars}
            chartType={preferences.chartType}
            volumeVisible={preferences.volume}
            emaLines={emaLines}
            rsi={rsi}
            macd={macd}
            overlay={overlay}
            datasetKey={datasetKey}
            pricePrecision={pricePrecision}
            priceScale={priceScale}
            dateOnly={!intraday}
            onVisibleRangeChange={onVisibleRangeChange}
            onPointBar={onPointBar}
            onTapBar={onTapBar}
            newsMarkers={pins}
            compareLines={compareLines}
            onReady={onReady}
          />

          {selectedPin && <ChartNewsPanel pins={pins} selected={selectedPin} interval={interval} onSelect={setPinTime} />}

          {rsiUnavailable && <p className={note}>RSI: {rsiUnavailable}</p>}
          {macdUnavailable && <p className={note}>MACD: {macdUnavailable}</p>}
          {showVpvr && visibleProfile?.status === 'unavailable' && <p className={note}>VPVR ยังใช้ไม่ได้: {visibleProfile.reason}</p>}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4">
            {/* The chart library's licence notice and link. Unconditional: the plot no
                longer carries the built-in mark, so this line is what satisfies it. */}
            <ChartAttribution className="!text-[13px]" />
            <div className="flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--text-muted)]">
              {footer}
              <DetailPopover triggerLabel="ดูข้อมูลของกราฟนี้" title="ข้อมูลของกราฟนี้" testId="chart-info">
                <div className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  <p>{symbol} · แท่ง {intervalOption(interval).label} · ช่วงข้อมูล {rangeOption(range).label} · {bars.length.toLocaleString()} แท่ง</p>
                  <p data-testid="price-adjustment-label">ราคา: {priceAdjustment.mode === 'adjusted' ? 'Adjusted' : 'Raw'} · {priceAdjustment.label}</p>
                  {priceAdjustment.downgradeReason && <p>{priceAdjustment.downgradeReason}</p>}
                  <p>วอลุ่ม “เท่า” เทียบกับเฉลี่ย {volumeAverageLabel(interval)}ก่อนหน้า</p>
                  {pins.length > 0 && <p>จุดเหนือแท่งคือข่าวในช่วงนั้น แตะเพื่ออ่าน</p>}
                  {showVpvr && visibleProfile?.status === 'available' && (
                    <p data-testid="vpvr-summary">
                      VPVR (ช่วงที่มองเห็น {visibleProfile.candleCount} แท่ง): POC {shownCurrency}{shown(visibleProfile.poc)} · VAH {shownCurrency}{shown(visibleProfile.vah)} · VAL {shownCurrency}{shown(visibleProfile.val)}
                    </p>
                  )}
                </div>
              </DetailPopover>
            </div>
          </div>
        </section>

        <ChartPanelTabs tab={tab} optionsAvailable={optionsTicker} onSelect={onTabChange}>
          {(tab === 'zone' || tab === 'plan') && zoneResult.status === 'available' && (
            <p className="-mt-1.5 mb-3 text-[13px] leading-relaxed text-[var(--text-secondary)]" data-testid="zone-basis">
              {zoneBasisText(interval, range)}
            </p>
          )}
          {tab === 'clean' && (
            <div data-testid="clean-chart-panel">
              <p className="-mt-1.5 mb-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">ไม่มีโซน แผน หรือจุดข่าวบนกราฟ เลือกอินดิเคเตอร์ที่อยากดูได้ที่นี่</p>
              <IndicatorToggles preferences={preferences} onToggle={onToggle} />
            </div>
          )}
          {tab === 'zone' && (
            <SupportResistancePanel
              rows={shownRows}
              acceptedPrice={acceptedPrice === null ? null : acceptedPrice * priceScale}
              basisLabel={zoneBasisLabel(interval)}
              unavailableReason={zoneResult.status === 'unavailable' ? zoneResult.reason : null}
              methodology={zoneResult.status === 'available' ? zoneResult.methodology : null}
              currency={shownCurrency}
              contextEntitled={contextEntitled}
              selectedId={selectedZone}
              onSelectZone={setPickedZone}
              zoneAlerts={zoneAlerts}
            />
          )}
          {tab === 'plan' && (zonePlan ? (
            <ZoneTradePlanCard
              plan={scalePlan(zonePlan, priceScale)}
              currency={shownCurrency}
              entryRow={zonePlan.status === 'ready' ? shownRows.find((row) => row.id === zonePlan.entryZoneId) : null}
              position={heldCost && { quantity: heldCost.quantity, averageCost: heldCost.averageCost * priceScale }}
            />
          ) : (
            <div className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]" data-testid="sr-plan-none">
              <p data-testid="sr-backtest-disclaimer">{ZONE_BACKTEST_FINDING}</p>
              {contextEntitled
                ? <p>{zoneResult.status === 'unavailable' ? zoneResult.reason : 'ยังไม่มีราคาปัจจุบันสำหรับสร้างแผน'}</p>
                : <LockedNotice capability="chart.sr.context" source="chart.sr-plan" />}
            </div>
          ))}
          {tab === 'options' && (
            <OptionsLevelsPanel
              chain={optionsSr.chain}
              result={optionsSr.result}
              loading={optionsSr.loading}
              expirations={optionsSr.expirations}
              selectedExpiration={optionsSr.selectedExpiration}
              retryAt={optionsSr.retryAt}
              currency={currency}
              acceptedPrice={acceptedPrice}
              onExpirationChange={optionsSr.setExpiration}
              onRetry={optionsSr.refresh}
            />
          )}
        </ChartPanelTabs>
      </div>
    </div>
  );
}

export type { UTCTimestamp };
export default TechnicalAnalysisChart;
