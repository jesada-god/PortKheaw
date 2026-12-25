'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TrackingModeExitMode,
  createChartEx,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { toDisplayBars, type CanonicalBar, type CanonicalDisplayMode, type DisplayBar } from '@/src/lib/analytics/canonical-bars';
import type { IndicatorPoint, MacdPoint } from '@/src/lib/analytics/chart-indicators';
import {
  addPriceSeries,
  priceSeriesKind,
  resolveDefaultViewport,
  setPriceSeriesData,
  updatePriceSeries,
  type PriceSeries,
  type PriceSeriesKind,
} from './price-series';
import { getChartThemeColors, subscribeToAppearanceChange } from '@/src/themes/chart-theme';
import { formatPrice } from '@/src/utils/format';
import { useLanguage } from '@/src/i18n/LanguageProvider';
import { fitPriceRange, type ChartOverlay } from './chart-levels';
import { NewYorkTimeScale, chartTimeOptions } from './chart-time';
import { COMPACT_CHART_WIDTH, LevelPrimitive, gutterWidth } from './level-primitive';

/** A visible logical bar-index range, reported for viewport-scoped analytics. */
export interface VisibleLogicalRange { from: number; to: number; }

export interface EmaLineSpec { id: string; label: string; color: string; points: readonly IndicatorPoint[] }

/** A dot above one bar: that day has news. */
export interface NewsMarkerSpec { time: number; prominent: boolean; hasResults: boolean }

export interface CompareLineSpec { id: string; color: string; points: readonly IndicatorPoint[] }

const NO_MARKERS: readonly NewsMarkerSpec[] = [];
const NO_COMPARE: readonly CompareLineSpec[] = [];
// Mid-tones that read on both the light and the dark chart.
const NEWS_COLOR = '#7c8799';
const NEWS_PROMINENT_COLOR = '#8b5cf6';

const RSI_PANE = 2;
const VOLUME_PANE_HEIGHT = 96;
const STUDY_PANE_HEIGHT = 110;
const MIN_PRICE_PANE_HEIGHT = 200;
/** Empty slots kept after the newest bar, so it never touches the gutter. */
const RIGHT_OFFSET_BARS = 3;
/** A phone has no width to spare for them. */
const COMPACT_RIGHT_OFFSET_BARS = 1;
const rightOffset = (compact: boolean) => (compact ? COMPACT_RIGHT_OFFSET_BARS : RIGHT_OFFSET_BARS);

interface PaneState {
  rsi: boolean;
  macd: boolean;
}

/**
 * Assign every pane before data is made visible. Lightweight Charts otherwise
 * redistributes empty/new panes internally, which can briefly give volume the
 * price pane's geometry while an indicator pane is being added or removed.
 */
export function applyTechnicalPaneLayout(
  chart: IChartApi,
  containerHeight: number,
  state: PaneState,
): void {
  const panes = chart.panes();
  const studies = Number(state.rsi) + Number(state.macd);
  const priceHeight = Math.max(
    MIN_PRICE_PANE_HEIGHT,
    Math.max(320, containerHeight) - VOLUME_PANE_HEIGHT - studies * STUDY_PANE_HEIGHT,
  );
  // Shares, not `setHeight`: each `setHeight` takes its room from the panes
  // sized before it, so the first of several studies ended up a sliver.
  panes[0]?.setStretchFactor(priceHeight);
  panes[1]?.setStretchFactor(VOLUME_PANE_HEIGHT);
  if (state.rsi) panes[RSI_PANE]?.setStretchFactor(STUDY_PANE_HEIGHT);
  if (state.macd) panes[state.rsi ? RSI_PANE + 1 : RSI_PANE]?.setStretchFactor(STUDY_PANE_HEIGHT);
}

function layout(fontFamily: string, compact: boolean) {
  const colors = getChartThemeColors();
  return {
    autoSize: false,
    layout: {
      textColor: colors.text,
      background: { type: ColorType.Solid, color: colors.background },
      // The library's own supported way to keep the TradingView mark out of the
      // plot. Allowed only because the licence's notice-and-link requirement is
      // met in the footer instead — see `ChartAttribution`, which
      // TechnicalAnalysisChart renders directly beneath this host.
      attributionLogo: false,
      panes: { separatorColor: colors.grid, separatorHoverColor: colors.axis, enableResize: true },
      fontSize: 13,
      fontFamily,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: colors.grid } },
    rightPriceScale: { visible: true, borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: rightOffset(compact) },
    crosshair: { vertLine: { color: colors.axis }, horzLine: { color: colors.axis } },
    // A finger held on the chart reads bars; lifting it puts the crosshair away.
    trackingMode: { exitMode: TrackingModeExitMode.OnTouchEnd },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { axisPressedMouseMove: { time: true, price: true }, mouseWheel: true, pinch: true },
  };
}

/**
 * The price the crosshair's horizontal line sits at, while it is over the price
 * pane. The library snaps that line to the nearest closing or line value of the
 * pointed bar and does not report where, so the same choice is made here.
 */
function pointedPrice(parameter: MouseEventParams<Time>, candles: PriceSeries): number | null {
  const y = parameter.point?.y;
  if (y == null || parameter.paneIndex !== 0) return null;
  let nearest: number | null = null;
  parameter.seriesData.forEach((data, series) => {
    if (series.getPane().paneIndex() !== 0 || (series.options().priceScaleId ?? 'right') !== 'right') return;
    const value = 'close' in data ? data.close : 'value' in data ? data.value : null;
    const at = value == null ? null : series.priceToCoordinate(value);
    if (at != null && (nearest == null || Math.abs(at - y) < Math.abs(nearest - y))) nearest = at;
  });
  return candles.coordinateToPrice(nearest ?? y);
}

/**
 * Volume points derived from the *same* bar array as the candles, so the two
 * series can never occupy different time slots. A slot whose volume the provider
 * did not report becomes a whitespace point: it holds its place on the timeline
 * without drawing a fabricated zero column.
 */
function volumeData(bars: readonly DisplayBar[]) {
  return bars.map((bar) => (bar.volume == null
    ? { time: bar.time as UTCTimestamp as Time }
    : {
      time: bar.time as UTCTimestamp as Time,
      value: bar.volume,
      color: bar.rawClose >= bar.rawOpen ? '#21b88366' : '#ee5a4f66',
    }));
}

function linePoints(points: readonly IndicatorPoint[]) {
  return points.map((point) => ({ time: point.time as UTCTimestamp as Time, value: point.value }));
}

/**
 * Whether the incoming bars are the previous bars plus at most one appended bar,
 * with every stable slot unchanged — the only case in which an incremental
 * `update()` is correct. Anything else is a new dataset and gets a full setData.
 */
export function canUpdateIncrementally(previous: readonly DisplayBar[], next: readonly DisplayBar[]): boolean {
  if (!previous.length || !next.length) return false;
  if (next.length < previous.length || next.length > previous.length + 1) return false;
  for (let index = 0; index < previous.length - 1; index += 1) {
    if (previous[index].time !== next[index].time) return false;
  }
  const previousLast = previous[previous.length - 1];
  if (next.length === previous.length) return previousLast.time === next[next.length - 1].time;
  // Exactly one appended bucket: the shared slot must still line up and the new
  // bucket must be strictly newer.
  return previousLast.time === next[previous.length - 1].time
    && next[next.length - 1].time > previousLast.time;
}

export interface TechnicalChartHostProps {
  bars: readonly CanonicalBar[];
  chartType: CanonicalDisplayMode;
  volumeVisible: boolean;
  emaLines: readonly EmaLineSpec[];
  rsi: { points: readonly IndicatorPoint[] } | null;
  macd: { points: readonly MacdPoint[] } | null;
  /** Bands and lines, with the tag each one has in the gutter. */
  overlay: ChartOverlay;
  /** Changing this refits the viewport once; a live tick never does. */
  datasetKey: string;
  /** Provider-declared symbol display precision, when available. */
  pricePrecision?: number;
  /** Shown price ÷ bar price. The crosshair reads converted; bars never move. */
  priceScale?: number;
  /** Bars of a day or longer: the crosshair gives their date without a time. */
  dateOnly?: boolean;
  onVisibleRangeChange?(range: VisibleLogicalRange | null): void;
  /** Epoch seconds of the bar under the crosshair; `null` whenever there is no crosshair. */
  onPointBar?(time: number | null): void;
  /** Every click or tap: the bar under it, or `null` for empty space. */
  onTapBar?(time: number | null): void;
  newsMarkers?: readonly NewsMarkerSpec[];
  /** Benchmarks, already on this stock's price scale. */
  compareLines?: readonly CompareLineSpec[];
  /** Receives an imperative reset handle for the toolbar. */
  onReady?(actions: { reset: () => void; fit: () => void } | null): void;
}

/**
 * One chart. One time scale.
 *
 * The candle pane, the volume pane, the RSI pane and the MACD pane are *panes of
 * a single lightweight-charts instance*, so they share one time scale by
 * construction. The previous implementation created two independent charts and
 * cross-posted their logical ranges; because each chart sizes its own price axis
 * (a price label and a volume label are different widths) the identical logical
 * range landed on different pixel offsets and the candles visibly ran ahead of
 * the volume columns. No amount of range syncing can fix that — only one chart
 * can.
 */
export function TechnicalChartHost({
  bars,
  chartType,
  volumeVisible,
  emaLines,
  rsi,
  macd,
  overlay,
  datasetKey,
  pricePrecision = 2,
  priceScale = 1,
  dateOnly = false,
  onVisibleRangeChange,
  onPointBar,
  onTapBar,
  newsMarkers = NO_MARKERS,
  compareLines = NO_COMPARE,
  onReady,
}: TechnicalChartHostProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<PriceSeries | null>(null);
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const emaRefs = useRef<ISeriesApi<'Line'>[]>([]);
  const compareRefs = useRef(new Map<string, ISeriesApi<'Line'>>());
  const markersRef = useRef<{ series: PriceSeries; plugin: ISeriesMarkersPluginApi<Time> } | null>(null);
  const rsiRefs = useRef<ISeriesApi<'Line'>[]>([]);
  const macdRefs = useRef<Array<ISeriesApi<'Line'> | ISeriesApi<'Histogram'>>>([]);
  const timeScaleBehaviorRef = useRef<NewYorkTimeScale | null>(null);
  const primitiveRef = useRef<LevelPrimitive | null>(null);
  const overlayRef = useRef(overlay);
  const previousBarsRef = useRef<DisplayBar[]>([]);
  /** Chart type the current series data was written with; a change forces a full rewrite. */
  const previousChartTypeRef = useRef<CanonicalDisplayMode | null>(null);
  const barsRef = useRef<readonly DisplayBar[]>([]);
  const fittedRef = useRef<string | null>(null);
  /** Only a change of series *shape* recreates the price series; Candles ↔
   *  Heikin-Ashi share one and just rewrite their data. */
  const seriesKind = priceSeriesKind(chartType);
  /** The shape to create at mount; later changes go through the swap effect. */
  const initialSeriesKindRef = useRef<PriceSeriesKind>(seriesKind);
  /** The shape actually on the chart right now. */
  const activeKindRef = useRef<PriceSeriesKind | null>(null);
  const disposedRef = useRef(false);
  const resizeFrameRef = useRef<number | null>(null);
  const rangeFrameRef = useRef<number | null>(null);
  const rangeHandlerRef = useRef(onVisibleRangeChange);
  const pointHandlerRef = useRef(onPointBar);
  const tapHandlerRef = useRef(onTapBar);
  const paneStateRef = useRef<PaneState>({ rsi: Boolean(rsi), macd: Boolean(macd) });
  const [ready, setReady] = useState(false);
  const english = useLanguage() === 'en';

  // Candles, volume, Heikin-Ashi and every tooltip value come from this one
  // derivation of the canonical bars — there is no second filtering path.
  const displayBars = useMemo(() => toDisplayBars(bars, chartType), [bars, chartType]);
  useLayoutEffect(() => { barsRef.current = displayBars; }, [displayBars]);
  useLayoutEffect(() => { rangeHandlerRef.current = onVisibleRangeChange; }, [onVisibleRangeChange]);
  useLayoutEffect(() => { pointHandlerRef.current = onPointBar; }, [onPointBar]);
  useLayoutEffect(() => { tapHandlerRef.current = onTapBar; }, [onTapBar]);

  const paneCount = 2 + (rsi ? 1 : 0) + (macd ? 1 : 0);
  const macdPane = rsi ? RSI_PANE + 1 : RSI_PANE;
  useLayoutEffect(() => {
    paneStateRef.current = { rsi: Boolean(rsi), macd: Boolean(macd) };
  }, [rsi, macd]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const compareSeries = compareRefs.current;
    disposedRef.current = false;
    const fontFamily = getComputedStyle(container).fontFamily || 'sans-serif';
    const timeScaleBehavior = new NewYorkTimeScale();
    timeScaleBehaviorRef.current = timeScaleBehavior;
    let compact = container.clientWidth > 0 && container.clientWidth < COMPACT_CHART_WIDTH;
    const chart: IChartApi = createChartEx(container, timeScaleBehavior, layout(fontFamily, compact));
    chartRef.current = chart;
    const unsubscribeAppearance = subscribeToAppearanceChange(window, () => {
      if (disposedRef.current || chartRef.current !== chart) return;
      // The offset is where the reader has scrolled to; a new theme must not move it.
      const { timeScale: { borderVisible }, ...options } = layout(fontFamily, compact);
      chart.applyOptions({ ...options, timeScale: { borderVisible } });
    });

    const candles = addPriceSeries(chart, initialSeriesKindRef.current, 0);
    activeKindRef.current = initialSeriesKindRef.current;
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    }, 1);
    candleRef.current = candles;
    volumeRef.current = volume;
    // The first drawable frame already has separate price and volume geometry.
    applyTechnicalPaneLayout(chart, container.clientHeight, paneStateRef.current);

    const primitive = new LevelPrimitive();
    primitiveRef.current = primitive;
    primitive.setFontFamily(fontFamily);
    try {
      candles.attachPrimitive(primitive);
      primitive.setOverlay(overlayRef.current);
    } catch { /* only throws on a disposed series */ }

    // The strip above the chart follows the crosshair and nothing else. A bar kept
    // after a tap had no mark on the chart to say it was not the newest one.
    let libraryLabelShown = true;
    const crosshair = (parameter: MouseEventParams<Time>) => {
      pointHandlerRef.current?.(parameter.time == null ? null : Number(parameter.time));
      const series = candleRef.current;
      const price = series ? pointedPrice(parameter, series) : null;
      // Over the price pane our own label is drawn, so level tags can make room.
      // On a phone the library's own would push the narrow gutter wider mid-touch;
      // the strip already gives the volume of the bar.
      const libraryLabel = price == null && !compact;
      if (libraryLabel !== libraryLabelShown) {
        libraryLabelShown = libraryLabel;
        chart.applyOptions({ crosshair: { horzLine: { labelVisible: libraryLabel } } });
      }
      const colors = getChartThemeColors();
      primitive.setPointer(!series || price == null ? null : {
        price,
        tag: { text: series.priceFormatter().format(price), color: colors.background, background: colors.text, bold: true },
      });
    };
    const click = (parameter: MouseEventParams<Time>) => {
      tapHandlerRef.current?.(parameter.time == null ? null : Number(parameter.time));
    };
    chart.subscribeCrosshairMove(crosshair);
    chart.subscribeClick(click);
    // A touch the system takes over (a notification, a swipe home) never ends as far
    // as the library knows, and would leave its crosshair behind.
    const touchCancelled = () => chart.clearCrosshairPosition();
    container.addEventListener('touchcancel', touchCancelled);

    // Viewport-scoped analytics (VPVR) re-slice the already-loaded candles on
    // pan/zoom. Coalesced through requestAnimationFrame; never a market request.
    const emitRange = () => {
      if (rangeFrameRef.current != null) cancelAnimationFrame(rangeFrameRef.current);
      rangeFrameRef.current = requestAnimationFrame(() => {
        rangeFrameRef.current = null;
        if (disposedRef.current || chartRef.current !== chart) return;
        try {
          const logical = chart.timeScale().getVisibleLogicalRange();
          rangeHandlerRef.current?.(logical ? { from: logical.from, to: logical.to } : null);
        } catch { /* time scale may be mid-teardown */ }
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(emitRange);

    const resize = () => {
      if (resizeFrameRef.current != null) cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        if (disposedRef.current || chartRef.current !== chart) return;
        const next = container.clientWidth < COMPACT_CHART_WIDTH;
        chart.applyOptions({
          width: Math.max(1, container.clientWidth),
          height: Math.max(320, container.clientHeight),
          rightPriceScale: { minimumWidth: gutterWidth(container.clientWidth) },
          // Only when it changes: setting it scrolls the chart back to the newest bar.
          ...(next === compact ? {} : { timeScale: { rightOffset: rightOffset(next) } }),
          ...(next ? { crosshair: { horzLine: { labelVisible: false } } } : {}),
        });
        if (next) libraryLabelShown = false;
        compact = next;
        applyTechnicalPaneLayout(chart, container.clientHeight, paneStateRef.current);
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    setReady(true);

    return () => {
      disposedRef.current = true;
      setReady(false);
      unsubscribeAppearance();
      observer.disconnect();
      chart.unsubscribeCrosshairMove(crosshair);
      chart.unsubscribeClick(click);
      container.removeEventListener('touchcancel', touchCancelled);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(emitRange);
      if (resizeFrameRef.current != null) { cancelAnimationFrame(resizeFrameRef.current); resizeFrameRef.current = null; }
      if (rangeFrameRef.current != null) { cancelAnimationFrame(rangeFrameRef.current); rangeFrameRef.current = null; }
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volumeRef.current = null;
      primitiveRef.current = null;
      emaRefs.current = [];
      compareSeries.clear();
      markersRef.current = null;
      rsiRefs.current = [];
      macdRefs.current = [];
      previousBarsRef.current = [];
      previousChartTypeRef.current = null;
      fittedRef.current = null;
    };
  }, []);

  // ── Chart type: swap the price series when its *shape* changes ─────────────
  // Candles, Hollow, Heikin-Ashi, OHLC, Line and Area are different series in
  // lightweight-charts, so a shape change replaces the series and re-attaches
  // what hangs off it. Panes, the time scale, the volume histogram and every
  // indicator series are untouched.
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!ready || !chart || disposedRef.current) return;
    if (activeKindRef.current === seriesKind) return;
    const previousSeries = candleRef.current;
    if (previousSeries) {
      try { chart.removeSeries(previousSeries); } catch { /* already removed */ }
    }
    const series = addPriceSeries(chart, seriesKind, 0);
    candleRef.current = series;
    activeKindRef.current = seriesKind;
    // A new series starts empty, so the next write must be a full setData.
    previousBarsRef.current = [];
    previousChartTypeRef.current = null;
    if (primitiveRef.current) {
      try {
        series.attachPrimitive(primitiveRef.current);
        primitiveRef.current.setOverlay(overlayRef.current);
      } catch { /* only throws on a disposed series */ }
    }
  }, [ready, seriesKind]);

  // The gutter holds the level tags, so the scale prints no numbers of its own;
  // the crosshair still gives the price under it, in the currency being shown.
  useLayoutEffect(() => {
    if (!ready || disposedRef.current) return;
    candleRef.current?.applyOptions({
      priceFormat: {
        type: 'custom',
        minMove: 10 ** -pricePrecision,
        formatter: (value: number) => formatPrice(value * priceScale, { precision: pricePrecision }),
        tickmarksFormatter: (values: readonly number[]) => values.map(() => ''),
      },
    });
  }, [ready, seriesKind, pricePrecision, priceScale]);

  // Before the bars are written below: writing them is what places the date marks.
  useLayoutEffect(() => {
    if (!ready || disposedRef.current) return;
    if (timeScaleBehaviorRef.current) timeScaleBehaviorRef.current.intraday = !dateOnly;
    chartRef.current?.applyOptions(chartTimeOptions(!dateOnly, english));
  }, [ready, dateOnly, english]);

  /**
   * The default view: fit everything, unless fitting would squeeze the bars
   * below a readable width — then open at that width, anchored to the newest
   * bar. History stays one pan away.
   */
  const applyDefaultViewport = useCallback((barCount: number) => {
    const chart = chartRef.current;
    if (!chart || disposedRef.current) return;
    try {
      const timeScale = chart.timeScale();
      const viewport = resolveDefaultViewport(
        typeof timeScale.width === 'function' ? timeScale.width() : 0,
        barCount,
      );
      if (viewport.mode === 'fit') { timeScale.fitContent(); return; }
      timeScale.applyOptions({ barSpacing: viewport.barSpacing });
      timeScale.scrollToRealTime();
    } catch { /* chart may be mid-teardown */ }
  }, []);

  const reset = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || disposedRef.current) return;
    try {
      chart.priceScale('right').applyOptions({ autoScale: true });
    } catch { /* chart may be mid-teardown */ }
    // Reset returns to the *default* view, which is the same readable-width view
    // the chart opens with — not a fit that squeezes a year into one screen.
    applyDefaultViewport(barsRef.current.length);
  }, [applyDefaultViewport]);
  const fit = useCallback(() => {
    if (!chartRef.current || disposedRef.current) return;
    try { chartRef.current.timeScale().fitContent(); } catch { /* mid-teardown */ }
  }, []);
  useLayoutEffect(() => {
    if (!ready) return;
    onReady?.({ reset, fit });
    return () => onReady?.(null);
  }, [ready, onReady, reset, fit]);

  // ── Candles + volume: one write path, always both together ─────────────────
  useLayoutEffect(() => {
    if (!ready || disposedRef.current) return;
    const candles = candleRef.current;
    const volume = volumeRef.current;
    if (!candles || !volume) return;
    const previous = previousBarsRef.current;
    // Switching Candles ↔ Heikin-Ashi keeps every timestamp but rewrites every
    // drawn OHLC, so it can never take the incremental path.
    const sameChartType = previousChartTypeRef.current === chartType;
    if (sameChartType && canUpdateIncrementally(previous, displayBars)) {
      // Finalize the previous bar first when a new bucket appeared, then the
      // newest one. Both series receive exactly the same bars in the same order.
      if (displayBars.length > previous.length && displayBars.length > 1) {
        const settled = displayBars[displayBars.length - 2];
        updatePriceSeries(candles, seriesKind, settled);
        volume.update(volumeData([settled])[0]);
      }
      const latest = displayBars[displayBars.length - 1];
      updatePriceSeries(candles, seriesKind, latest);
      volume.update(volumeData([latest])[0]);
    } else {
      setPriceSeriesData(candles, seriesKind, displayBars);
      volume.setData(volumeData(displayBars));
    }
    previousBarsRef.current = [...displayBars];
    previousChartTypeRef.current = chartType;
    if (displayBars.length >= 2 && fittedRef.current !== datasetKey) {
      fittedRef.current = datasetKey;
      applyDefaultViewport(displayBars.length);
    }
  }, [ready, displayBars, chartType, seriesKind, datasetKey, applyDefaultViewport]);

  useLayoutEffect(() => {
    if (!ready || disposedRef.current || !volumeRef.current) return;
    volumeRef.current.applyOptions({ visible: volumeVisible });
  }, [ready, volumeVisible]);

  // ── EMA overlays on the price pane ─────────────────────────────────────────
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!ready || !chart || disposedRef.current) return;
    emaRefs.current.forEach((series) => {
      try { chart.removeSeries(series); } catch { /* already removed */ }
    });
    emaRefs.current = emaLines.map((line) => {
      const series = chart.addSeries(LineSeries, {
        color: line.color,
        lineWidth: 2,
        // No built-in title: it would print over the newest candles. The strip
        // above the chart names the line and gives its value.
        title: '',
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
      }, 0);
      series.setData(linePoints(line.points));
      return series;
    });
  }, [ready, emaLines]);

  // ── SPY / QQQ on the price pane ────────────────────────────────────────────
  // Series are kept and only their data rewritten: panning re-bases the line on
  // the first visible bar, many times a second.
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!ready || !chart || disposedRef.current) return;
    const wanted = new Set(compareLines.map((line) => line.id));
    compareRefs.current.forEach((series, id) => {
      if (wanted.has(id)) return;
      try { chart.removeSeries(series); } catch { /* already removed */ }
      compareRefs.current.delete(id);
    });
    compareLines.forEach((line) => {
      let series = compareRefs.current.get(line.id);
      if (!series) {
        series = chart.addSeries(LineSeries, {
          color: line.color,
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          title: '',
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
        }, 0);
        compareRefs.current.set(line.id, series);
      }
      series.setData(linePoints(line.points));
    });
  }, [ready, compareLines]);

  // ── News dots ──────────────────────────────────────────────────────────────
  // Above the bar, never on it. They hang off the price series, so a new chart
  // shape needs a new plugin.
  useLayoutEffect(() => {
    const candles = candleRef.current;
    if (!ready || !candles || disposedRef.current) return;
    if (markersRef.current?.series !== candles) markersRef.current = null;
    if (!markersRef.current && !newsMarkers.length) return;
    markersRef.current ??= { series: candles, plugin: createSeriesMarkers(candles, []) as ISeriesMarkersPluginApi<Time> };
    markersRef.current.plugin.setMarkers(newsMarkers.map((marker) => ({
      time: marker.time as UTCTimestamp as Time,
      position: 'aboveBar' as const,
      shape: 'circle' as const,
      color: marker.prominent ? NEWS_PROMINENT_COLOR : NEWS_COLOR,
      size: marker.prominent ? 1 : 0.5,
      ...(marker.hasResults ? { text: 'งบ' } : {}),
    })));
  }, [ready, newsMarkers, seriesKind]);

  // ── RSI / MACD sub-panes ───────────────────────────────────────────────────
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!ready || !chart || disposedRef.current) return;
    [...rsiRefs.current, ...macdRefs.current].forEach((series) => {
      try { chart.removeSeries(series); } catch { /* already removed */ }
    });
    rsiRefs.current = [];
    macdRefs.current = [];
    // Drop panes that are no longer needed so a disabled indicator leaves no gap.
    try {
      while (chart.panes().length > paneCount) chart.removePane(chart.panes().length - 1);
    } catch { /* pane API unavailable mid-teardown */ }

    if (rsi) {
      const line = chart.addSeries(LineSeries, {
        color: '#2dd4bf', lineWidth: 2, title: '', lastValueVisible: false, priceLineVisible: false,
        // The three reference lines are the axis; ordinary ticks would sit under them.
        priceFormat: { type: 'custom', minMove: 0.01, formatter: (value: number) => value.toFixed(0), tickmarksFormatter: (values: readonly number[]) => values.map(() => '') },
        // Always wide enough for 30, 50 and 70 to be read apart.
        autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
          const range = original()?.priceRange;
          return { priceRange: { minValue: Math.min(20, range?.minValue ?? 20), maxValue: Math.max(80, range?.maxValue ?? 80) } };
        },
      }, RSI_PANE);
      applyTechnicalPaneLayout(chart, containerRef.current?.clientHeight ?? 0, paneStateRef.current);
      line.setData(linePoints(rsi.points));
      [
        { value: 70, color: '#f87171' },
        { value: 50, color: '#64748b' },
        { value: 30, color: '#34d399' },
      ].forEach((reference) => {
        line.createPriceLine({
          price: reference.value,
          color: reference.color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        });
      });
      rsiRefs.current = [line];
    }

    if (macd) {
      const histogram = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'price', precision: 4, minMove: 0.0001 },
        priceScaleId: 'right',
        lastValueVisible: false,
        priceLineVisible: false,
      }, macdPane);
      applyTechnicalPaneLayout(chart, containerRef.current?.clientHeight ?? 0, paneStateRef.current);
      histogram.setData(macd.points.flatMap((point) => (point.histogram == null ? [] : [{
        time: point.time as UTCTimestamp as Time,
        value: point.histogram,
        color: point.histogram >= 0 ? '#00c57f88' : '#ff3b3088',
      }])));
      const macdLine = chart.addSeries(LineSeries, {
        color: '#fb7185', lineWidth: 2, title: '', lastValueVisible: false, priceLineVisible: false,
      }, macdPane);
      macdLine.setData(linePoints(macd.points.map((point) => ({ time: point.time, value: point.macd }))));
      const signalLine = chart.addSeries(LineSeries, {
        color: '#facc15', lineWidth: 2, title: '', lastValueVisible: false, priceLineVisible: false,
      }, macdPane);
      signalLine.setData(linePoints(macd.points.flatMap((point) => (point.signal == null ? [] : [{ time: point.time, value: point.signal }]))));
      macdRefs.current = [histogram, macdLine, signalLine];
    }
    applyTechnicalPaneLayout(chart, containerRef.current?.clientHeight ?? 0, paneStateRef.current);
  }, [ready, rsi, macd, paneCount, macdPane]);

  // ── Levels: bands, lines, tags, and an axis that has room for them ─────────
  useLayoutEffect(() => {
    overlayRef.current = overlay;
    if (!ready || disposedRef.current) return;
    primitiveRef.current?.setOverlay(overlay);
    candleRef.current?.applyOptions({
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        return info?.priceRange ? { ...info, priceRange: fitPriceRange(info.priceRange, overlay) } : info;
      },
    });
  }, [ready, overlay, seriesKind]);

  return (
    <div
      className="relative h-[calc(460px+var(--studies))] w-full md:h-[calc(560px+var(--studies))]"
      // Each study adds its own pane below; the price pane never pays for it.
      style={{ '--studies': `${(paneCount - 2) * STUDY_PANE_HEIGHT}px` } as CSSProperties}
      data-testid="technical-chart-host"
      aria-label="กราฟราคาพร้อมปริมาณการซื้อขายและอินดิเคเตอร์"
    >
      <div ref={containerRef} className="h-full w-full" />
      {chartType === 'heikin-ashi' && (
        <span
          className="pointer-events-none absolute left-3 top-2 z-10 rounded-md border border-[var(--accent)] bg-[var(--chart-bg)] px-2 py-0.5 text-[13px] font-semibold text-[var(--accent)]"
          data-testid="chart-type-badge"
        >
          Heikin Ashi
        </span>
      )}
      {/* The tags are painted on canvas, which no screen reader can see. */}
      <ul className="sr-only" data-testid="chart-tags" aria-label="ระดับราคาบนกราฟ">
        {overlay.lines.map((line) => <li key={line.id} data-testid={`chart-tag-${line.id}`}>{line.tag.text}</li>)}
      </ul>
    </div>
  );
}

export default TechnicalChartHost;
