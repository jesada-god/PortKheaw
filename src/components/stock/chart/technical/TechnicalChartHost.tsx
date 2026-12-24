'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { InstitutionalOverlaySpec } from '@/src/lib/analytics/institutional-sr/overlay-spec';
import { toDisplayBars, type CanonicalBar, type CanonicalDisplayMode, type DisplayBar } from '@/src/lib/analytics/canonical-bars';
import type { IndicatorPoint, MacdPoint } from '@/src/lib/analytics/chart-indicators';
import { InstitutionalOverlayPrimitive } from '../chart-institutional-primitive';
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
import { buildChartLabelLines, type ChartPriceLineSpec, type EmaLineSpec } from './chart-labels';

/** A visible logical bar-index range, reported for viewport-scoped analytics. */
export interface VisibleLogicalRange { from: number; to: number; }

export type { ChartPriceLineSpec, EmaLineSpec };

/** A dot above one bar: that day has news. */
export interface NewsMarkerSpec { time: number; prominent: boolean; hasResults: boolean }

export interface CompareLineSpec { id: string; color: string; points: readonly IndicatorPoint[] }

const NO_MARKERS: readonly NewsMarkerSpec[] = [];
const NO_COMPARE: readonly CompareLineSpec[] = [];
// Mid-tones that read on both the light and the dark chart.
const NEWS_COLOR = '#7c8799';
const NEWS_PROMINENT_COLOR = '#8b5cf6';

const EMPTY_SPEC: InstitutionalOverlaySpec = { bands: [], lines: [] };
const RSI_PANE = 2;
const VOLUME_PANE_HEIGHT = 96;
const STUDY_PANE_HEIGHT = 110;
const MIN_PRICE_PANE_HEIGHT = 200;
/** Empty slots kept after the newest bar, so it never touches the price scale. */
const RIGHT_OFFSET_BARS = 8;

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
  panes[0]?.setHeight(priceHeight);
  panes[1]?.setHeight(VOLUME_PANE_HEIGHT);
  if (state.rsi) panes[RSI_PANE]?.setHeight(STUDY_PANE_HEIGHT);
  if (state.macd) panes[state.rsi ? RSI_PANE + 1 : RSI_PANE]?.setHeight(STUDY_PANE_HEIGHT);
}

function layout() {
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
      panes: { separatorColor: colors.border, separatorHoverColor: colors.axis, enableResize: true },
    },
    grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
    rightPriceScale: { visible: true, borderColor: colors.border },
    timeScale: { borderColor: colors.border, timeVisible: true, secondsVisible: false, rightOffset: RIGHT_OFFSET_BARS },
    crosshair: { vertLine: { color: colors.axis }, horzLine: { color: colors.axis } },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { axisPressedMouseMove: { time: true, price: true }, mouseWheel: true, pinch: true },
  };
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
      color: bar.rawClose >= bar.rawOpen ? '#00c57f99' : '#ff3b3099',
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
  priceLines: readonly ChartPriceLineSpec[];
  overlaySpec: InstitutionalOverlaySpec;
  /** Changing this refits the viewport once; a live tick never does. */
  datasetKey: string;
  /** Provider-declared symbol display precision, when available. */
  pricePrecision?: number;
  /** Shown price ÷ bar price. The axis and labels read converted; bars never move. */
  priceScale?: number;
  onVisibleRangeChange?(range: VisibleLogicalRange | null): void;
  /** Epoch seconds of the bar pointed at or tapped; `null` when there is none. */
  onPointBar?(time: number | null): void;
  /** Every click or tap: the bar under it, or `null` for empty space. */
  onTapBar?(time: number | null): void;
  newsMarkers?: readonly NewsMarkerSpec[];
  /** Benchmarks, already on this stock's price scale. */
  compareLines?: readonly CompareLineSpec[];
  /** Receives an imperative reset handle for the toolbar. */
  onReady?(actions: { reset: () => void; fit: () => void } | null): void;
  heightClassName?: string;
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
  priceLines,
  overlaySpec,
  datasetKey,
  pricePrecision = 2,
  priceScale = 1,
  onVisibleRangeChange,
  onPointBar,
  onTapBar,
  newsMarkers = NO_MARKERS,
  compareLines = NO_COMPARE,
  onReady,
  heightClassName = 'h-[460px] md:h-[560px]',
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
  const priceLineRefs = useRef<IPriceLine[]>([]);
  const primitiveRef = useRef<InstitutionalOverlayPrimitive | null>(null);
  const overlaySpecRef = useRef(overlaySpec);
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
    const chart = createChart(container, layout());
    chartRef.current = chart;
    const unsubscribeAppearance = subscribeToAppearanceChange(window, () => {
      if (disposedRef.current || chartRef.current !== chart) return;
      chart.applyOptions(layout());
      // The label chips are painted on the canvas, so they need the new surface
      // colour too — the chart's own options never reach a primitive.
      primitiveRef.current?.setTheme({ background: getChartThemeColors().background });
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

    const primitive = new InstitutionalOverlayPrimitive();
    primitiveRef.current = primitive;
    primitive.setTheme({ background: getChartThemeColors().background });
    try {
      candles.attachPrimitive(primitive);
      primitive.setSpec(overlaySpecRef.current ?? EMPTY_SPEC);
    } catch { /* only throws on a disposed series */ }

    // A mouse points by hovering. A finger has no hover, so its tap picks a bar
    // and keeps it until the same bar, or empty space, is tapped.
    let hovering = false;
    let tapped: number | null = null;
    const crosshair = (parameter: MouseEventParams<Time>) => {
      hovering = parameter.time != null;
      if (hovering) tapped = null;
      pointHandlerRef.current?.(hovering ? Number(parameter.time) : tapped);
    };
    const click = (parameter: MouseEventParams<Time>) => {
      const time = parameter.time == null ? null : Number(parameter.time);
      tapHandlerRef.current?.(time);
      if (hovering) return;
      tapped = time === tapped ? null : time;
      pointHandlerRef.current?.(tapped);
    };
    chart.subscribeCrosshairMove(crosshair);
    chart.subscribeClick(click);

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
        chart.applyOptions({
          width: Math.max(1, container.clientWidth),
          height: Math.max(320, container.clientHeight),
        });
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
      priceLineRefs.current = [];
      previousBarsRef.current = [];
      previousChartTypeRef.current = null;
      fittedRef.current = null;
    };
  }, []);

  // ── Chart type: swap the price series when its *shape* changes ─────────────
  // Candles, Hollow, Heikin-Ashi, OHLC, Line and Area are different series in
  // lightweight-charts, so a shape change replaces the series and re-attaches
  // what hangs off it (the overlay primitive here; the S/R price lines in their
  // own effect, which also keys on the chart type). Panes, the time scale, the
  // volume histogram and every indicator series are untouched.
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
    priceLineRefs.current = [];
    if (primitiveRef.current) {
      try {
        series.attachPrimitive(primitiveRef.current);
        primitiveRef.current.setSpec(overlaySpecRef.current ?? EMPTY_SPEC);
      } catch { /* only throws on a disposed series */ }
    }
  }, [ready, seriesKind]);

  // The price axis: the instrument's own decimals, in the currency being shown.
  useLayoutEffect(() => {
    if (!ready || disposedRef.current) return;
    candleRef.current?.applyOptions({
      priceFormat: priceScale === 1
        ? { type: 'price', precision: pricePrecision, minMove: 10 ** -pricePrecision }
        : {
          type: 'custom',
          minMove: 10 ** -pricePrecision,
          formatter: (value: number) => formatPrice(value * priceScale, { precision: pricePrecision }),
        },
    });
  }, [ready, seriesKind, pricePrecision, priceScale]);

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
        color: '#2dd4bf', lineWidth: 2, title: '', lastValueVisible: true, priceLineVisible: false,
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
        color: '#fb7185', lineWidth: 2, title: '', lastValueVisible: true, priceLineVisible: false,
      }, macdPane);
      macdLine.setData(linePoints(macd.points.map((point) => ({ time: point.time, value: point.macd }))));
      const signalLine = chart.addSeries(LineSeries, {
        color: '#facc15', lineWidth: 2, title: '', lastValueVisible: true, priceLineVisible: false,
      }, macdPane);
      signalLine.setData(linePoints(macd.points.flatMap((point) => (point.signal == null ? [] : [{ time: point.time, value: point.signal }]))));
      macdRefs.current = [histogram, macdLine, signalLine];
    }
    applyTechnicalPaneLayout(chart, containerRef.current?.clientHeight ?? 0, paneStateRef.current);
  }, [ready, rsi, macd, paneCount, macdPane]);

  // ── S/R + accepted-price lines ─────────────────────────────────────────────
  useLayoutEffect(() => {
    const candles = candleRef.current;
    if (!ready || !candles || disposedRef.current) return;
    priceLineRefs.current.forEach((line) => {
      try { candles.removePriceLine(line); } catch { /* already removed */ }
    });
    // The stroke stays a lightweight-charts price line — it is pinned to the real
    // price and follows zoom/pan by construction. Its title is deliberately empty:
    // the label layer draws the text, on the left edge.
    priceLineRefs.current = priceLines.map((spec) => candles.createPriceLine({
      price: spec.price,
      color: spec.color,
      lineWidth: spec.width ?? 1,
      lineStyle: spec.dashed ? LineStyle.Dashed : LineStyle.Solid,
      axisLabelVisible: spec.axisLabel ?? false,
      title: '',
    }));
    return () => {
      priceLineRefs.current.forEach((line) => {
        try { candleRef.current?.removePriceLine(line); } catch { /* chart removed */ }
      });
      priceLineRefs.current = [];
    };
    // `seriesKind` is a dependency because the lines hang off the price series:
    // when that series is replaced they must be created again on the new one.
  }, [ready, priceLines, seriesKind]);

  // Every label is one layer with a single collision pass, so nothing can print
  // on top of anything else.
  const labelLines = useMemo(
    () => buildChartLabelLines({ priceLines, pricePrecision, priceScale }),
    [priceLines, pricePrecision, priceScale],
  );
  const labelledSpec = useMemo<InstitutionalOverlaySpec>(() => ({
    ...(overlaySpec ?? EMPTY_SPEC),
    lines: [...(overlaySpec?.lines ?? []), ...labelLines],
  }), [overlaySpec, labelLines]);

  useLayoutEffect(() => {
    overlaySpecRef.current = labelledSpec;
    if (!ready || disposedRef.current || !primitiveRef.current) return;
    primitiveRef.current.setSpec(labelledSpec);
  }, [ready, labelledSpec]);

  return (
    <div
      className={`relative w-full ${heightClassName}`}
      data-testid="technical-chart-host"
      aria-label="กราฟราคาพร้อมปริมาณการซื้อขายและอินดิเคเตอร์"
    >
      <div ref={containerRef} className="h-full w-full" />
      {/*
        The labels themselves are painted on the chart canvas, which no screen
        reader and no DOM assertion can see. This mirrors them as text: same
        strings, same edge, no second visual layer over the price pane.
      */}
      <div className="sr-only" data-testid="chart-label-layer" aria-label="ป้ายกำกับบนกราฟ">
        {labelledSpec.lines.map((line) => (
          <span key={line.id} data-testid={`chart-label-${line.id}`} data-side={line.side ?? 'left'}>
            {line.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export default TechnicalChartHost;
