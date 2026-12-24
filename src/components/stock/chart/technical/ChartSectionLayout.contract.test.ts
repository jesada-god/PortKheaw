import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Structural guards for the Chart → Options → S/R stack.
 *
 * jsdom has no layout engine, so these assert the *rules* that keep the stack
 * from overflowing (fluid widths, scroll containers, stacking grids) rather
 * than measuring pixels — the pixel check is a browser step. They also keep
 * provider/transport diagnostics out of the production copy.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const chart = read('src/components/stock/chart/technical/TechnicalAnalysisChart.tsx');
const options = read('src/components/stock/chart/technical/OptionsLevelsPanel.tsx');
const sr = read('src/components/stock/chart/technical/SupportResistancePanel.tsx');
const popover = read('src/components/ui/DetailPopover.tsx');
const candleChart = read('src/components/stock/IntradayChartPanel.tsx');

/** The narrowest supported viewport, in the rem unit Tailwind's min-w-[…] uses. */
const MIN_VIEWPORT_REM = 320 / 16;

describe('Chart section order', () => {
  it('places Options after the chart host and S/R after Options in the source order', () => {
    const chartHost = chart.indexOf('<TechnicalChartHost');
    const optionsPanel = chart.indexOf('<OptionsLevelsPanel');
    const srPanel = chart.indexOf('<SupportResistancePanel');
    expect(chartHost).toBeGreaterThan(-1);
    expect(optionsPanel).toBeGreaterThan(chartHost);
    expect(srPanel).toBeGreaterThan(optionsPanel);
  });

  /**
   * The slot's position must not depend on the reader's TOGGLE — that is what
   * would make the page reflow differently on mobile than on desktop. It may
   * depend on the INSTRUMENT: an instrument nothing lists options on has no
   * Options section to place, and `optionsAvailable` is the only thing allowed
   * to remove it.
   */
  it('never lets the Options toggle decide whether the slot exists', () => {
    expect(chart).not.toContain('{preferences.options && <OptionsLevelsPanel');
    expect(chart).toContain('expanded={preferences.options && optionsTicker}');
    expect(chart).toContain('{optionsAvailable && <OptionsLevelsPanel');
  });

  /**
   * The instrument gate has to sit on the LOADER, not just on the markup. With
   * it only on the render, a commodity page would still have issued expiration
   * and chain requests for a contract nobody writes options on, every time the
   * toggle happened to be remembered as on from the last equity.
   */
  it('gates the options loader on the instrument, not only its panel', () => {
    expect(chart).toContain('symbol.trim().length > 0 && optionsAvailable');
  });
});

describe('Responsive rules below the chart', () => {
  it('keeps every panel fluid — no fixed pixel widths that can exceed a 320px viewport', () => {
    for (const source of [options, sr, popover]) {
      expect(source).not.toMatch(/\bw-\[\d{3,}px\]/);
      expect(source).not.toMatch(/\bmin-w-\[\d{3,}px\]/);
    }
  });

  it('lets the longer novice-friendly S/R name column shrink and wrap on mobile', () => {
    expect(sr).toContain('grid-cols-[minmax(0,1fr)_auto_auto_1.25rem]');
    expect(sr).toContain('min-w-0 text-xs leading-tight');
  });

  it('stacks the three Options summary cards before squeezing them', () => {
    expect(options).toContain('grid-cols-1 gap-2 sm:grid-cols-3');
  });

  it('scrolls the strike table inside its own container instead of widening the page', () => {
    expect(options).toContain('overflow-x-auto');
    const minWidth = options.match(/min-w-\[([\d.]+)rem\]/);
    expect(minWidth).not.toBeNull();
    expect(Number(minWidth![1])).toBeLessThanOrEqual(MIN_VIEWPORT_REM);
  });

  it('caps every popover at the viewport width and uses a bottom sheet on mobile', () => {
    expect(popover).toContain('max-w-[calc(100vw-2rem)]');
    // Pinned above the floating dock rather than at the viewport edge, which is
    // where the capsule now sits.
    expect(popover).toContain('fixed inset-x-3 bottom-[var(--dock-clearance)]');
    expect(popover).toContain('sm:absolute');
  });

  it('uses one small ⓘ affordance and no oversized question-mark controls', () => {
    for (const source of [options, sr]) {
      expect(source).toContain('DetailPopover');
      expect(source).not.toMatch(/>\s*\?\s*</);
    }
  });
});

/**
 * The bar's values are a strip above the plot, in normal flow. Anything placed
 * over the pane would sooner or later sit on the newest candle.
 */
describe('Bar readout placement', () => {
  it('comes before the chart host and never floats over it', () => {
    expect(chart.indexOf('<ChartReadout')).toBeGreaterThan(-1);
    expect(chart.indexOf('<ChartReadout')).toBeLessThan(chart.indexOf('<TechnicalChartHost'));
    expect(chart).not.toContain('chart-tooltip');
    expect(read('src/components/stock/chart/technical/ChartReadout.tsx')).not.toMatch(/\b(absolute|fixed|sticky)\b/);
  });
});

describe('Production copy below the chart', () => {
  // The panels below the chart are pure presentation, so their whole source is
  // rendered copy. The candle panel also performs transport work (it reads a
  // Retry-After header), so it is asserted on structure instead.
  const productionCopy = [options, sr].join('\n');

  it('never puts provider or transport words in a primary status label', () => {
    expect(options).not.toMatch(/Alpaca · Delayed|provider-ready|fetch completed/);
    // Provider names appear only through the shared presentation mapper.
    expect(options).not.toMatch(/\{chain\.provider\}/);
    expect(options).toContain('presentOptionsProvenance');
    expect(options).toContain('presentOptionsStatus');
  });

  it('keeps raw diagnostics out of the rendered copy', () => {
    for (const token of ['Too Many Requests', 'Retry-After', 'cacheStatus', 'singleFlight', 'Discarded']) {
      expect(productionCopy, token).not.toContain(token);
    }
    // The user-facing chart metadata is only the timestamp of the last
    // successful data update; source/status details stay internal.
    expect(candleChart).toContain('chart-last-updated');
    expect(candleChart).not.toContain('chart-history-detail');
    expect(candleChart).not.toContain('<DataProvenance');
    expect(candleChart).not.toContain('bars · ');
    expect(candleChart).not.toContain('History: ');
  });

  it('shares one loading/success/failure vocabulary', () => {
    const presentation = read('src/lib/stock-detail/options-presentation.ts');
    expect(presentation).toContain('กำลังโหลดข้อมูล…');
    expect(presentation).toContain('โหลดข้อมูลสำเร็จ');
    expect(presentation).toContain('โหลดข้อมูลไม่สำเร็จ');
  });
});
