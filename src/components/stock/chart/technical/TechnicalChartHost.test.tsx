// @vitest-environment jsdom

import React, { StrictMode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lightweight = vi.hoisted(() => ({ charts: [] as Array<Record<string, unknown>> }));
const markers = vi.hoisted(() => ({ created: [] as { series: unknown; set: ReturnType<typeof vi.fn> }[] }));

interface PriceLineStub {
  options: {
    price: number;
    color: string;
    lineWidth: number;
    lineStyle: number;
    axisLabelVisible: boolean;
    title: string;
  };
  applyOptions: ReturnType<typeof vi.fn>;
}

interface SeriesStub {
  definition: string;
  paneIndex: number | undefined;
  /** Price lines currently attached — created minus removed. */
  livePriceLines: PriceLineStub[];
  setData: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  createPriceLine: ReturnType<typeof vi.fn>;
  removePriceLine: ReturnType<typeof vi.fn>;
  applyOptions: ReturnType<typeof vi.fn>;
  attachPrimitive: ReturnType<typeof vi.fn>;
  detachPrimitive: ReturnType<typeof vi.fn>;
  priceToCoordinate: ReturnType<typeof vi.fn>;
}

/** Pixels the stubbed time scale reports; drives the readable-spacing rule. */
const timeScaleWidth = vi.hoisted(() => ({ value: 900 }));

vi.mock('lightweight-charts', () => {
  const definition = (name: string) => ({ name });
  return {
    ColorType: { Solid: 'solid' },
    LineStyle: { Solid: 0, Dashed: 2, Dotted: 1 },
    TrackingModeExitMode: { OnTouchEnd: 0, OnNextTap: 1 },
    CandlestickSeries: definition('Candlestick'),
    HistogramSeries: definition('Histogram'),
    LineSeries: definition('Line'),
    AreaSeries: definition('Area'),
    BarSeries: definition('Bar'),
    createSeriesMarkers: vi.fn((series: unknown) => {
      const set = vi.fn();
      markers.created.push({ series, set });
      return { setMarkers: set };
    }),
    TickMarkType: { Year: 0, Month: 1, DayOfMonth: 2, Time: 3, TimeWithSeconds: 4 },
    defaultHorzScaleBehavior: () => class {},
    createChartEx: vi.fn((container: HTMLElement, _behavior: unknown, chartOptions: Record<string, unknown>) => {
      const series: SeriesStub[] = [];
      const panes: Array<{ setStretchFactor: ReturnType<typeof vi.fn> }> = [
        { setStretchFactor: vi.fn() }, { setStretchFactor: vi.fn() },
      ];
      const timeScale = {
        subscribeVisibleLogicalRangeChange: vi.fn(),
        unsubscribeVisibleLogicalRangeChange: vi.fn(),
        getVisibleLogicalRange: vi.fn(() => ({ from: 0, to: 10 })),
        fitContent: vi.fn(),
        scrollToRealTime: vi.fn(),
        width: vi.fn(() => timeScaleWidth.value),
        applyOptions: vi.fn(),
      };
      const chart = {
        container,
        /** The options the host asked for — what the attribution contract reads. */
        chartOptions,
        series,
        removed: 0,
        addSeries: vi.fn((def: { name: string }, _options: unknown, paneIndex?: number) => {
          const livePriceLines: PriceLineStub[] = [];
          const item: SeriesStub = {
            definition: def.name,
            paneIndex,
            livePriceLines,
            setData: vi.fn(),
            update: vi.fn(),
            createPriceLine: vi.fn((options: PriceLineStub['options']) => {
              const line: PriceLineStub = { options, applyOptions: vi.fn() };
              livePriceLines.push(line);
              return line;
            }),
            removePriceLine: vi.fn((line: PriceLineStub) => {
              const index = livePriceLines.indexOf(line);
              if (index >= 0) livePriceLines.splice(index, 1);
            }),
            applyOptions: vi.fn(),
            attachPrimitive: vi.fn(),
            detachPrimitive: vi.fn(),
            priceToCoordinate: vi.fn(() => 10),
          };
          series.push(item);
          if (paneIndex !== undefined) {
            while (panes.length <= paneIndex) panes.push({ setStretchFactor: vi.fn() });
          }
          return item;
        }),
        removeSeries: vi.fn((target: SeriesStub) => {
          const index = series.indexOf(target);
          if (index >= 0) series.splice(index, 1);
        }),
        panes: vi.fn(() => panes),
        removePane: vi.fn(() => { panes.pop(); }),
        priceScale: vi.fn(() => ({ applyOptions: vi.fn() })),
        timeScale: vi.fn(() => timeScale),
        subscribeCrosshairMove: vi.fn(),
        unsubscribeCrosshairMove: vi.fn(),
        subscribeClick: vi.fn(),
        unsubscribeClick: vi.fn(),
        clearCrosshairPosition: vi.fn(),
        applyOptions: vi.fn(),
        remove: vi.fn(() => { chart.removed += 1; }),
      };
      lightweight.charts.push(chart);
      return chart;
    }),
  };
});

import { TechnicalChartHost, canUpdateIncrementally } from './TechnicalChartHost';
import { EMPTY_OVERLAY, currentPriceLine, type ChartOverlay } from './chart-levels';
import { normalizeCanonicalBars, toDisplayBars, type CanonicalBar } from '@/src/lib/analytics/canonical-bars';
import { emaSeries } from '@/src/lib/analytics/chart-indicators';

const DAY = 86_400;
const START = Date.UTC(2026, 0, 5) / 1_000;

function bars(count: number, options: { missingVolumeAt?: number } = {}): CanonicalBar[] {
  return normalizeCanonicalBars(Array.from({ length: count }, (_, index) => ({
    time: START + index * DAY,
    open: 100 + index,
    high: 102 + index,
    low: 99 + index,
    close: 101 + index,
    volume: index === options.missingVolumeAt ? null : 1_000 + index,
  })));
}

const resizeCallbacks: Array<() => void> = [];
class ResizeObserverMock {
  constructor(callback: () => void) { resizeCallbacks.push(callback); }
  observe = vi.fn();
  disconnect = vi.fn();
}

function baseProps(data: CanonicalBar[]) {
  return {
    bars: data,
    chartType: 'candlestick' as const,
    volumeVisible: true,
    emaLines: [],
    rsi: null,
    macd: null,
    overlay: EMPTY_OVERLAY as ChartOverlay,
    datasetKey: 'AAPL:1D:1y',
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  lightweight.charts.length = 0;
  markers.created.length = 0;
  resizeCallbacks.length = 0;
  timeScaleWidth.value = 900;
  fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: createRoot(host) };
}

const candlesOf = (chart: Record<string, unknown>) => (chart.series as SeriesStub[]).find((item) => item.definition === 'Candlestick')!;
const volumeOf = (chart: Record<string, unknown>) => (chart.series as SeriesStub[]).find((item) => item.definition === 'Histogram' && item.paneIndex === 1)!;

describe('TechnicalChartHost — one chart, one time scale', () => {
  it('creates exactly one chart instance with candles and volume as panes of it', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} />));

    expect(lightweight.charts).toHaveLength(1);
    const chart = lightweight.charts[0];
    expect(candlesOf(chart).paneIndex).toBe(0);
    expect(volumeOf(chart).paneIndex).toBe(1);
    const panes = (chart.panes as () => Array<{ setStretchFactor: ReturnType<typeof vi.fn> }>)();
    expect(panes[0].setStretchFactor).toHaveBeenCalledWith(224);
    expect(panes[1].setStretchFactor).toHaveBeenCalledWith(96);
    expect(panes[1].setStretchFactor.mock.invocationCallOrder[0])
      .toBeLessThan(volumeOf(chart).setData.mock.invocationCallOrder[0]);
    await act(async () => root.unmount());
  });

  /*
   * The in-plot TradingView mark is off, and it is off the way the library
   * supports: an option the host passes at creation. The licence debt it used to
   * pay is paid by the footer instead (see `ChartAttribution`), so this asserts
   * the request itself — not the absence of a rendered element, which any
   * stylesheet could fake.
   */
  it('asks the library to leave the attribution mark out of the plot', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} />));

    const options = lightweight.charts[0].chartOptions as { layout: { attributionLogo: boolean } };
    expect(options.layout.attributionLogo).toBe(false);
    await act(async () => root.unmount());
  });

  it('does not create a second chart under React Strict Mode', async () => {
    const { root } = mount();
    await act(async () => root.render(<StrictMode><TechnicalChartHost {...baseProps(bars(20))} /></StrictMode>));
    expect(lightweight.charts.filter((chart) => chart.removed === 0)).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it('gives candles and volume identical timestamps in the same order', async () => {
    const data = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));

    const chart = lightweight.charts[0];
    const candleData = candlesOf(chart).setData.mock.calls.at(-1)?.[0] as Array<{ time: number }>;
    const volumePoints = volumeOf(chart).setData.mock.calls.at(-1)?.[0] as Array<{ time: number }>;
    expect(candleData).toHaveLength(volumePoints.length);
    candleData.forEach((point, index) => expect(point.time).toBe(volumePoints[index].time));
    await act(async () => root.unmount());
  });

  it('holds the volume slot with a whitespace point when the provider reported none', async () => {
    const data = bars(20, { missingVolumeAt: 5 });
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));

    const chart = lightweight.charts[0];
    const candleData = candlesOf(chart).setData.mock.calls.at(-1)?.[0] as Array<{ time: number }>;
    const volumePoints = volumeOf(chart).setData.mock.calls.at(-1)?.[0] as Array<{ time: number; value?: number }>;
    expect(volumePoints).toHaveLength(candleData.length);
    expect(volumePoints[5].time).toBe(candleData[5].time);
    // No fabricated zero: the slot exists but carries no value.
    expect(volumePoints[5].value).toBeUndefined();
    await act(async () => root.unmount());
  });

  it('updates the newest candle and its volume together, never one without the other', async () => {
    const data = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    const chart = lightweight.charts[0];
    const candles = candlesOf(chart);
    const volume = volumeOf(chart);
    candles.update.mockClear();
    volume.update.mockClear();

    const ticked = [...data];
    ticked[ticked.length - 1] = { ...ticked[ticked.length - 1], close: 999, volume: 5_000 };
    await act(async () => root.render(<TechnicalChartHost {...baseProps(ticked)} />));

    expect(candles.update).toHaveBeenCalledTimes(1);
    expect(volume.update).toHaveBeenCalledTimes(1);
    expect((candles.update.mock.calls[0][0] as { time: number }).time)
      .toBe((volume.update.mock.calls[0][0] as { time: number }).time);
    // A live tick must not restart the whole series.
    expect(candles.setData).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it('appends a new bucket to both series at the same timestamp', async () => {
    const data = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    const chart = lightweight.charts[0];
    const candles = candlesOf(chart);
    const volume = volumeOf(chart);
    candles.update.mockClear();
    volume.update.mockClear();

    const appended = [...data, {
      time: START + 20 * DAY, open: 121, high: 123, low: 120, close: 122, volume: 2_000, partial: true,
    }];
    await act(async () => root.render(<TechnicalChartHost {...baseProps(appended)} />));

    expect(candles.update.mock.calls).toHaveLength(volume.update.mock.calls.length);
    candles.update.mock.calls.forEach((call, index) => {
      expect((call[0] as { time: number }).time).toBe((volume.update.mock.calls[index][0] as { time: number }).time);
    });
    await act(async () => root.unmount());
  });

  it('replaces the series wholesale when the dataset is not an append', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} />));
    const chart = lightweight.charts[0];
    const candles = candlesOf(chart);
    const volume = volumeOf(chart);

    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(40))} datasetKey="AAPL:1D:5y" />));
    expect(candles.setData).toHaveBeenCalledTimes(2);
    expect(volume.setData).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });
});

describe('TechnicalChartHost — indicator panes never fetch', () => {
  const data = bars(260);

  it('adds EMA overlays to the price pane without a market request', async () => {
    const series = emaSeries(data, 20);
    if (series.status !== 'available') throw new Error('fixture too short');
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    fetchMock.mockClear();

    await act(async () => root.render(
      <TechnicalChartHost {...baseProps(data)} emaLines={[{ id: 'ema20', label: 'EMA 20', color: '#f59e0b', points: series.points }]} />,
    ));
    const chart = lightweight.charts[0];
    const emaLine = (chart.series as SeriesStub[]).find((item) => item.definition === 'Line');
    expect(emaLine?.paneIndex).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('dates a daily bar without a time, and an intraday one with it', async () => {
    const { root } = mount();
    const timeVisible = () => (lightweight.charts[0].applyOptions as ReturnType<typeof vi.fn>).mock.calls
      .map(([options]) => (options as { timeScale?: { timeVisible?: boolean } }).timeScale?.timeVisible).filter((value) => value != null).at(-1);
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} dateOnly />));
    expect(timeVisible()).toBe(false);
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    expect(timeVisible()).toBe(true);
    await act(async () => root.unmount());
  });

  it('prints no EMA name or value over the candles', async () => {
    const { host, root } = mount();
    await act(async () => root.render(
      <TechnicalChartHost
        {...baseProps(data)}
        emaLines={[{ id: 'ema20', label: 'EMA 20', color: '#f59e0b', points: [{ time: data[20].time, value: 10.86 }] }]}
      />,
    ));
    const emaOptions = (lightweight.charts[0].addSeries as ReturnType<typeof vi.fn>).mock.calls
      .find((call) => (call[0] as { name: string }).name === 'Line')?.[1] as { title?: string };
    expect(emaOptions.title).toBe('');
    expect(host.textContent).not.toContain('EMA');
    await act(async () => root.unmount());
  });

  it('keeps pane and series ownership deterministic through rapid chart/indicator changes', async () => {
    const { root } = mount();
    const rsiPoints = data.map((bar) => ({ time: bar.time, value: 55 }));
    const macdPoints = data.map((bar) => ({ time: bar.time, macd: 1, signal: 0.5, histogram: 0.5 }));
    for (let index = 0; index < 10; index += 1) {
      await act(async () => root.render(
        <TechnicalChartHost
          {...baseProps(data)}
          chartType={index % 2 ? 'heikin-ashi' : 'candlestick'}
          rsi={index % 3 === 0 ? { points: rsiPoints } : null}
          macd={index % 4 === 0 ? { points: macdPoints } : null}
        />,
      ));
    }
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} rsi={null} macd={null} />));
    const chart = lightweight.charts[0];
    expect((chart.series as SeriesStub[]).filter((item) => item.paneIndex === 0)).toHaveLength(1);
    expect((chart.series as SeriesStub[]).filter((item) => item.paneIndex === 1)).toHaveLength(1);
    expect((chart.panes as () => unknown[])()).toHaveLength(2);
    expect(lightweight.charts.filter((item) => item.removed === 0)).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it('opens an RSI pane below volume and closes it again, without fetching', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    fetchMock.mockClear();
    const rsiPoints = data.map((bar) => ({ time: bar.time, value: 55 }));

    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} rsi={{ points: rsiPoints }} />));
    const chart = lightweight.charts[0];
    expect((chart.series as SeriesStub[]).some((item) => item.paneIndex === 2)).toBe(true);

    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} rsi={null} />));
    expect((chart.series as SeriesStub[]).some((item) => item.paneIndex === 2)).toBe(false);
    expect(chart.removePane).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('draws MACD as line, signal and histogram in its own pane, without fetching', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} />));
    fetchMock.mockClear();
    const macdPoints = data.map((bar) => ({ time: bar.time, macd: 1, signal: 0.5, histogram: 0.5 }));

    await act(async () => root.render(<TechnicalChartHost {...baseProps(data)} macd={{ points: macdPoints }} />));
    const chart = lightweight.charts[0];
    const macdPane = (chart.series as SeriesStub[]).filter((item) => item.paneIndex === 2);
    expect(macdPane).toHaveLength(3);
    expect(macdPane.filter((item) => item.definition === 'Line')).toHaveLength(2);
    expect(macdPane.filter((item) => item.definition === 'Histogram')).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('switches to Heikin-Ashi without fetching, keeping timestamps and raw volume', async () => {
    const short = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} />));
    const chart = lightweight.charts[0];
    const volume = volumeOf(chart);
    const rawVolume = volume.setData.mock.calls.at(-1)?.[0] as Array<{ time: number; value: number }>;
    fetchMock.mockClear();

    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} chartType="heikin-ashi" />));
    const haCandles = candlesOf(chart).setData.mock.calls.at(-1)?.[0] as Array<{ time: number; close: number }>;
    const haVolume = volume.setData.mock.calls.at(-1)?.[0] as Array<{ time: number; value: number }>;

    expect(fetchMock).not.toHaveBeenCalled();
    haCandles.forEach((point, index) => expect(point.time).toBe(rawVolume[index].time));
    haVolume.forEach((point, index) => expect(point.value).toBe(rawVolume[index].value));
    // Heikin-Ashi actually transformed the drawn OHLC.
    const expected = toDisplayBars(short, 'heikin-ashi');
    haCandles.forEach((point, index) => expect(point.close).toBeCloseTo(expected[index].close, 10));
    await act(async () => root.unmount());
  });

  it('swaps the price series for Line, Area, OHLC and Hollow without fetching or touching volume', async () => {
    const short = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} />));
    const chart = lightweight.charts[0];
    const volume = volumeOf(chart);
    const originalVolume = volume.setData.mock.calls.at(-1)?.[0] as Array<{ time: number; value?: number }>;
    fetchMock.mockClear();

    for (const [chartType, expected] of [
      ['line', 'Line'], ['area', 'Area'], ['ohlc', 'Bar'], ['hollow-candles', 'Candlestick'],
    ] as const) {
      await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} chartType={chartType} />));
      const price = (chart.series as SeriesStub[]).find((item) => item.paneIndex === 0)!;
      expect(price.definition).toBe(expected);
      // The new series is written in full, from the same bars.
      const written = price.setData.mock.calls.at(-1)?.[0] as Array<{ time: number }>;
      expect(written).toHaveLength(short.length);
      // Exactly one price series on the price pane — the old one is removed.
      expect((chart.series as SeriesStub[]).filter((item) => item.paneIndex === 0)).toHaveLength(1);
    }

    // Line and area carry the closing value only; OHLC carries the traded bar.
    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} chartType="line" />));
    const line = (chart.series as SeriesStub[]).find((item) => item.paneIndex === 0)!;
    const linePoints = line.setData.mock.calls.at(-1)?.[0] as Array<{ value?: number; close?: number }>;
    expect(linePoints[0].value).toBe(short[0].close);
    expect(linePoints[0].close).toBeUndefined();

    expect(fetchMock).not.toHaveBeenCalled();
    // The volume histogram is never recreated by a chart-type change, and the
    // traded sizes it carries are byte-for-byte the ones it started with.
    expect(volumeOf(chart)).toBe(volume);
    expect(volume.setData.mock.calls.at(-1)?.[0]).toEqual(originalVolume);
    await act(async () => root.unmount());
  });

  it('moves the levels to the new series after a chart-type swap', async () => {
    const short = bars(20);
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} />));
    const chart = lightweight.charts[0];
    const primitive = candlesOf(chart).attachPrimitive.mock.calls[0][0];
    await act(async () => root.render(<TechnicalChartHost {...baseProps(short)} chartType="line" />));
    const line = (chart.series as SeriesStub[]).find((item) => item.paneIndex === 0)!;
    expect(line.definition).toBe('Line');
    expect(line.attachPrimitive.mock.calls).toEqual([[primitive]]);
    await act(async () => root.unmount());
  });

  it('opens at a readable bar width instead of squeezing a long history to fit', async () => {
    // 900px / 260 bars ≈ 3.5px per bar — too tight to count a level touch.
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(260))} />));
    const chart = lightweight.charts[0];
    const timeScale = (chart.timeScale as () => Record<string, ReturnType<typeof vi.fn>>)();
    expect(timeScale.applyOptions).toHaveBeenCalledWith({ barSpacing: 9 });
    expect(timeScale.scrollToRealTime).toHaveBeenCalled();
    // The whole history is still loaded; only the viewport starts nearer.
    expect(candlesOf(chart).setData.mock.calls.at(-1)?.[0]).toHaveLength(260);
    await act(async () => root.unmount());
  });

  it('still fits the content when the bars already have room to breathe', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} />));
    const chart = lightweight.charts[0];
    const timeScale = (chart.timeScale as () => Record<string, ReturnType<typeof vi.fn>>)();
    expect(timeScale.fitContent).toHaveBeenCalled();
    expect(timeScale.applyOptions).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('disposes the chart exactly once on unmount', async () => {
    const { root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} />));
    const chart = lightweight.charts[0];
    await act(async () => root.unmount());
    expect(chart.remove).toHaveBeenCalledTimes(1);
  });
});

describe('TechnicalChartHost — levels and their tags', () => {
  const data = bars(60);
  const text = { precision: 2 };
  const colors = { text: '#ffffff', accent: '#d7ff00', accentText: '#000000' };
  const at = (price: number): ChartOverlay => ({
    bands: [],
    lines: [
      { id: 'zone-r1', price: 170, color: '#ee5a4f', dashed: true, width: 1, tag: { text: 'ต้าน 1  170.00', color: '#ee5a4f' } },
      ...currentPriceLine(price, text, colors),
    ],
  });
  const withLevels = (extra: Record<string, unknown> = {}) => <TechnicalChartHost {...baseProps(data)} overlay={at(140.81)} {...extra} />;

  it('writes each tag once, for screen readers too, and leaves the price scale to the tags', async () => {
    const { host, root } = mount();
    await act(async () => root.render(withLevels()));
    expect([...host.querySelectorAll('[data-testid="chart-tags"] li')].map((item) => item.textContent)).toEqual(['ต้าน 1  170.00', 'ราคา  140.81']);
    const chart = lightweight.charts[0];
    // Neither the library's own price chip nor its price lines repeat them.
    expect(((chart.addSeries as ReturnType<typeof vi.fn>).mock.calls[0][1] as { lastValueVisible: boolean }).lastValueVisible).toBe(false);
    expect((chart.series as SeriesStub[]).flatMap((series) => series.livePriceLines)).toEqual([]);
    const formats = candlesOf(chart).applyOptions.mock.calls.flatMap(([options]) => options.priceFormat ?? []);
    expect(formats.at(-1).tickmarksFormatter([100, 120])).toEqual(['', '']);
    expect(formats.at(-1).formatter(1234.5)).toBe('1,234.50');
    await act(async () => root.unmount());
  });

  it('keeps two to four empty bars after the newest one', async () => {
    const { root } = mount();
    await act(async () => root.render(withLevels()));
    const { rightOffset } = (lightweight.charts[0].chartOptions as { timeScale: { rightOffset: number } }).timeScale;
    expect(rightOffset).toBeGreaterThanOrEqual(2);
    expect(rightOffset).toBeLessThanOrEqual(4);
    await act(async () => root.unmount());
  });

  it('fits the price axis to the bars and the levels on show', async () => {
    const { root } = mount();
    await act(async () => root.render(withLevels()));
    const candles = candlesOf(lightweight.charts[0]);
    const range = () => candles.applyOptions.mock.calls.flatMap(([options]) => options.autoscaleInfoProvider ?? []).at(-1)(() => ({ priceRange: { minValue: 100, maxValue: 160 } })).priceRange;
    expect(range()).toEqual({ minValue: 100, maxValue: 170 });
    await act(async () => root.render(withLevels({ overlay: EMPTY_OVERLAY })));
    expect(range()).toEqual({ minValue: 100, maxValue: 160 });
    await act(async () => root.unmount());
  });

  it('follows a moving accepted price instead of pinning the first one drawn', async () => {
    const { host, root } = mount();
    await act(async () => root.render(withLevels()));
    await act(async () => root.render(withLevels({ overlay: at(141.5) })));
    expect(host.querySelector('[data-testid="chart-tag-current"]')?.textContent).toBe('ราคา  141.50');
    expect(host.querySelectorAll('[data-testid="chart-tag-current"]')).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it('points at a bar only while the crosshair is on it; a tap leaves nothing behind', async () => {
    const onPointBar = vi.fn();
    const { root } = mount();
    await act(async () => root.render(withLevels({ onPointBar })));
    const chart = lightweight.charts[0];
    const hover = (chart.subscribeCrosshairMove as ReturnType<typeof vi.fn>).mock.calls[0][0] as (event: { time?: number }) => void;
    const tap = (chart.subscribeClick as ReturnType<typeof vi.fn>).mock.calls[0][0] as (event: { time?: number }) => void;
    const last = () => onPointBar.mock.calls.at(-1)?.[0];
    hover({ time: data[5].time });
    expect(last()).toBe(data[5].time);
    hover({});
    expect(last()).toBeNull();
    tap({ time: data[7].time });
    expect(last()).toBeNull();
    await act(async () => root.unmount());
  });

  it('puts the crosshair away when the finger lifts, or when the system takes the touch', async () => {
    const { root } = mount();
    await act(async () => root.render(withLevels()));
    const chart = lightweight.charts[0] as { container: HTMLElement; chartOptions: { trackingMode: unknown }; clearCrosshairPosition: ReturnType<typeof vi.fn> };
    expect(chart.chartOptions.trackingMode).toEqual({ exitMode: 0 });
    chart.container.dispatchEvent(new Event('touchcancel'));
    expect(chart.clearCrosshairPosition).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});

describe('what the candles are', () => {
  // The week of 21 December 2026 that was drawn as a small green candle.
  const week = [
    { time: START, open: 7.6, high: 7.9, low: 7.2, close: 7.4, volume: 10, partial: false },
    { time: START + 7 * DAY, open: 8.06, high: 8.23, low: 6.85, close: 7.09, volume: 10, partial: false },
  ];
  const drawn = (index: number) => {
    const { series } = lightweight.charts[0] as unknown as { series: SeriesStub[] };
    return series.find((item) => item.definition === (index ? 'Histogram' : 'Candlestick'))!.setData.mock.calls.at(-1)![0].at(-1);
  };

  it('draws the traded prices, with a volume column that agrees on the colour', async () => {
    const { host, root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(week)} chartType="candlestick" />));
    expect(drawn(0)).toMatchObject({ open: 8.06, high: 8.23, low: 6.85, close: 7.09 });
    expect(drawn(1).color).toBe('#ee5a4f66');
    expect(host.querySelector('[data-testid="chart-type-badge"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it('says so on the chart when they are Heikin Ashi', async () => {
    const { host, root } = mount();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(week)} chartType="heikin-ashi" />));
    expect(drawn(0).close).toBeCloseTo(7.5575);
    expect(host.querySelector('[data-testid="chart-type-badge"]')?.textContent).toBe('Heikin Ashi');
    await act(async () => root.unmount());
  });
});

describe('news dots and benchmarks', () => {
  const pin = { time: START + 3 * DAY, prominent: true, hasResults: true };

  it('puts dots above their bars and moves them to the new series when the shape changes', async () => {
    const { root } = mount();
    const props = baseProps(bars(20));
    await act(async () => root.render(<TechnicalChartHost {...props} />));
    expect(markers.created).toHaveLength(0);
    await act(async () => root.render(<TechnicalChartHost {...props} newsMarkers={[pin]} />));
    expect(markers.created[0].set).toHaveBeenLastCalledWith([expect.objectContaining({ time: pin.time, position: 'aboveBar', text: 'งบ' })]);
    await act(async () => root.render(<TechnicalChartHost {...props} chartType="line" newsMarkers={[pin]} />));
    expect(markers.created).toHaveLength(2);
    expect(markers.created[1].series).not.toBe(markers.created[0].series);
    expect(markers.created[1].set).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<TechnicalChartHost {...props} chartType="line" newsMarkers={[]} />));
    expect(markers.created[1].set).toHaveBeenLastCalledWith([]);
    await act(async () => root.unmount());
  });

  it('reports every tap, on a bar or off one', async () => {
    const { root } = mount();
    const onTapBar = vi.fn();
    await act(async () => root.render(<TechnicalChartHost {...baseProps(bars(20))} onTapBar={onTapBar} />));
    const click = (lightweight.charts[0].subscribeClick as ReturnType<typeof vi.fn>).mock.calls[0][0];
    click({ time: START }); click({});
    expect(onTapBar.mock.calls).toEqual([[START], [null]]);
    await act(async () => root.unmount());
  });

  it('re-bases a benchmark in place and removes it when switched off', async () => {
    const { root } = mount();
    const props = baseProps(bars(20));
    const line = (value: number) => [{ id: 'SPY', color: '#888888', points: [{ time: START, value }] }];
    await act(async () => root.render(<TechnicalChartHost {...props} compareLines={line(100)} />));
    const lines = () => (lightweight.charts[0].series as SeriesStub[]).filter((item) => item.definition === 'Line');
    const [series] = lines();
    await act(async () => root.render(<TechnicalChartHost {...props} compareLines={line(120)} />));
    expect(lines()).toEqual([series]);
    expect(series.setData).toHaveBeenLastCalledWith([{ time: START, value: 120 }]);
    await act(async () => root.render(<TechnicalChartHost {...props} />));
    expect(lines()).toEqual([]);
    await act(async () => root.unmount());
  });
});

describe('incremental update predicate', () => {
  const display = (data: CanonicalBar[]) => toDisplayBars(data, 'candlestick');

  it('accepts an in-place update of the newest bar', () => {
    const data = bars(10);
    const ticked = [...data];
    ticked[9] = { ...ticked[9], close: 500 };
    expect(canUpdateIncrementally(display(data), display(ticked))).toBe(true);
  });

  it('accepts exactly one appended bucket', () => {
    const data = bars(10);
    const appended = [...data, { time: START + 10 * DAY, open: 1, high: 2, low: 0.5, close: 1.5, volume: 5, partial: true }];
    expect(canUpdateIncrementally(display(data), display(appended))).toBe(true);
  });

  it('rejects a changed historical slot, a shrink and a multi-bar jump', () => {
    const data = bars(10);
    const shifted = bars(10).map((bar, index) => (index === 3 ? { ...bar, time: bar.time + 1 } : bar));
    expect(canUpdateIncrementally(display(data), display(shifted))).toBe(false);
    expect(canUpdateIncrementally(display(data), display(bars(9)))).toBe(false);
    expect(canUpdateIncrementally(display(data), display(bars(13)))).toBe(false);
  });
});
