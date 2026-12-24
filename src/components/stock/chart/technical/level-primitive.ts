import type { ISeriesApi, ISeriesPrimitive, IPrimitivePaneRenderer, IPrimitivePaneView, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { EMPTY_OVERLAY, spreadTags, spreadTagsAround, type ChartOverlay, type ChartTag } from './chart-levels';

interface BitmapScope {
  context: CanvasRenderingContext2D;
  bitmapSize: { width: number; height: number };
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
interface BitmapTarget { useBitmapCoordinateSpace(callback: (scope: BitmapScope) => void): void }

/** How far a line or band runs on into the gutter, towards its tag. */
const LINE_OVERHANG = 8;
const TAG_LEFT = 12;
const TAG_RIGHT_MARGIN = 6;
const TAG_HEIGHT = 26;
export const TAG_SPACING = 28;
const TAG_FONT_SIZE = 13;
const TAG_PADDING = 8;
const TAG_RADIUS = 7;
/** The date axis fades out over this much of its left end. */
const DATE_FADE_FROM = 10;
const DATE_FADE_TO = 34;

/** The gutter's width, for a chart this wide. */
export function gutterWidth(chartWidth: number): number {
  return chartWidth < 480 ? 126 : 134;
}

function paneView(draw: (scope: BitmapScope) => void, zOrder: 'bottom' | 'normal'): IPrimitivePaneView {
  const renderer: IPrimitivePaneRenderer = { draw: (target: unknown) => (target as BitmapTarget).useBitmapCoordinateSpace(draw) };
  return { renderer: () => renderer, zOrder: () => zOrder };
}

/**
 * Paints the levels: bands and lines behind the bars, and their tags in the
 * right-hand gutter, which is the price scale's own strip. A tag can therefore
 * never cover a bar. Prices are mapped to pixels on every frame, so all of it
 * follows a zoom or a pan.
 */
export class LevelPrimitive implements ISeriesPrimitive<Time> {
  private overlay: ChartOverlay = EMPTY_OVERLAY;
  private pointer: { price: number; tag: ChartTag } | null = null;
  private fontFamily = 'system-ui, sans-serif';
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly panes = [paneView((scope) => this.drawPlot(scope), 'bottom')];
  private readonly gutters = [paneView((scope) => this.drawGutter(scope), 'normal')];
  private readonly dates = [paneView((scope) => this.fadeDates(scope), 'normal')];

  attached(param: SeriesAttachedParameter<Time>): void {
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.series = null;
    this.requestUpdate = null;
  }

  paneViews(): readonly IPrimitivePaneView[] { return this.panes; }
  priceAxisPaneViews(): readonly IPrimitivePaneView[] { return this.gutters; }
  timeAxisPaneViews(): readonly IPrimitivePaneView[] { return this.dates; }

  setOverlay(overlay: ChartOverlay): void {
    this.overlay = overlay;
    this.requestUpdate?.();
  }

  /** The price under the pointer, which the level tags step aside for. */
  setPointer(pointer: { price: number; tag: ChartTag } | null): void {
    if (pointer?.price === this.pointer?.price) return;
    this.pointer = pointer;
    this.requestUpdate?.();
  }

  setFontFamily(fontFamily: string): void {
    this.fontFamily = fontFamily;
    this.requestUpdate?.();
  }

  /**
   * A date centred on a bar at the left edge would be sliced through a digit, so
   * the axis fades out there. The date under the pointer is on a layer above.
   */
  private fadeDates({ context: ctx, bitmapSize: { height }, horizontalPixelRatio: hr }: BitmapScope): void {
    const fade = ctx.createLinearGradient(DATE_FADE_FROM * hr, 0, DATE_FADE_TO * hr, 0);
    fade.addColorStop(0, 'rgba(0, 0, 0, 1)');
    fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, DATE_FADE_TO * hr, height);
    ctx.restore();
  }

  private y(price: number, ratio: number): number | null {
    try {
      const coordinate = this.series?.priceToCoordinate(price);
      return coordinate == null ? null : coordinate * ratio;
    } catch {
      return null; // the series may be mid-teardown
    }
  }

  private drawLevels({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }: BitmapScope, width: number): void {
    for (const band of this.overlay.bands) {
      const top = this.y(band.high, vr);
      const bottom = this.y(band.low, vr);
      if (top == null || bottom == null) continue;
      const height = Math.max(6 * vr, bottom - top);
      ctx.fillStyle = band.fill;
      ctx.fillRect(0, top, width, height);
      ctx.fillStyle = band.border;
      const edge = Math.max(1, 1.5 * vr);
      ctx.fillRect(0, top, width, edge);
      ctx.fillRect(0, top + height - edge, width, edge);
    }
    for (const line of this.overlay.lines) {
      const y = line.width > 0 ? this.y(line.price, vr) : null;
      if (y == null) continue;
      const stroke = Math.max(1, Math.round(line.width * vr));
      ctx.strokeStyle = line.color;
      ctx.lineWidth = stroke;
      ctx.setLineDash(line.dashed ? [5 * hr, 4 * hr] : []);
      ctx.beginPath();
      // Half a pixel off the grid blurs a one-pixel line.
      const crisp = Math.round(y) + (stroke % 2) / 2;
      ctx.moveTo(0, crisp);
      ctx.lineTo(width, crisp);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  private drawPlot(scope: BitmapScope): void {
    const { context: ctx, bitmapSize: { width }, verticalPixelRatio: vr } = scope;
    const histogram = this.overlay.histogram;
    if (histogram) {
      const longest = width * histogram.widthRatio;
      for (const bar of histogram.bars) {
        const top = this.y(bar.priceHigh, vr);
        const bottom = this.y(bar.priceLow, vr);
        if (top == null || bottom == null || bar.ratio <= 0) continue;
        ctx.fillStyle = `rgba(148, 163, 184, ${bar.kind === 'poc' ? 0.6 : bar.kind === 'value-area' ? 0.34 : 0.16})`;
        ctx.fillRect(width - longest * bar.ratio, top, longest * bar.ratio, Math.max(1, bottom - top - vr));
      }
    }
    this.drawLevels(scope, width);
  }

  private drawGutter(scope: BitmapScope): void {
    const { context: ctx, bitmapSize: { width, height }, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope;
    this.drawLevels(scope, LINE_OVERHANG * hr);
    const visible = this.overlay.lines.flatMap((line) => {
      const y = this.y(line.price, vr);
      return y == null || y < 0 || y > height ? [] : [{ y, tag: line.tag }];
    });
    const ys = visible.map((item) => item.y);
    const half = (TAG_HEIGHT / 2) * vr;
    const pointed = this.pointer ? this.y(this.pointer.price, vr) : null;
    const pointerY = pointed == null || pointed < 0 || pointed > height ? null : Math.min(Math.max(pointed, half), height - half);
    const centres = pointerY == null
      ? spreadTags(ys, height, TAG_SPACING * vr)
      : spreadTagsAround(ys, height, TAG_SPACING * vr, pointerY);
    const left = TAG_LEFT * hr;
    const available = width - left - TAG_RIGHT_MARGIN * hr;
    visible.forEach(({ tag }, index) => this.drawTag(ctx, tag, left, centres[index], available, hr, vr));
    if (this.pointer && pointerY != null) this.drawTag(ctx, this.pointer.tag, left, pointerY, available, hr, vr);
  }

  private drawTag(ctx: CanvasRenderingContext2D, tag: ChartTag, left: number, centre: number, width: number, hr: number, vr: number): void {
    if (tag.background) {
      ctx.fillStyle = tag.background;
      ctx.beginPath();
      ctx.roundRect(left, centre - (TAG_HEIGHT / 2) * vr, width, TAG_HEIGHT * vr, TAG_RADIUS * hr);
      ctx.fill();
    }
    ctx.font = `${tag.bold ? 600 : 400} ${TAG_FONT_SIZE * vr}px ${this.fontFamily}`;
    ctx.fillStyle = tag.color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    // The last argument squeezes a rare over-long price instead of cutting it off.
    ctx.fillText(tag.text, left + TAG_PADDING * hr, centre + vr, width - TAG_PADDING * 1.5 * hr);
  }
}
