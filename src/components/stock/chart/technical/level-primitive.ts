import type { ISeriesApi, ISeriesPrimitive, IPrimitivePaneRenderer, IPrimitivePaneView, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { EMPTY_OVERLAY, mergeTags, placeTags, type ChartLine, type ChartOverlay, type ChartTag } from './chart-levels';

interface BitmapScope {
  context: CanvasRenderingContext2D;
  bitmapSize: { width: number; height: number };
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
interface BitmapTarget { useBitmapCoordinateSpace(callback: (scope: BitmapScope) => void): void }

/** Everything about a tag's size, in CSS pixels. */
interface TagStyle {
  /** How far a line or band runs on into the gutter, towards its tag. */
  overhang: number;
  left: number;
  right: number;
  padding: number;
  /** Above and under the text. */
  inset: number;
  lineHeight: number;
  /** A tag on one line, and the price of a taller one. */
  font: number;
  /** The names of a tag that takes more than one line. */
  nameFont: number;
  /** As small as a line may be set to save breaking it. */
  smallest: number;
}
const WIDE: TagStyle = { overhang: 8, left: 12, right: 6, padding: 8, inset: 5, lineHeight: 16, font: 13, nameFont: 12, smallest: 13 };
const COMPACT: TagStyle = { overhang: 3, left: 8, right: 0, padding: 3, inset: 3, lineHeight: 13, font: 12, nameFont: 11, smallest: 11 };
export const TAG_GAP = 2;
const TAG_RADIUS = 6;
/** Closer than this, a tag still reads as being on its line. */
const LEADER_FROM = 1;
/** The date axis fades out over this much of its left end. */
const DATE_FADE_FROM = 10;
const DATE_FADE_TO = 34;

/** Below this the chart is on a phone, and the bars need the width more than the tags do. */
export const COMPACT_CHART_WIDTH = 480;
/** A gutter narrower than this belongs to a phone's chart. */
const WIDE_GUTTER = 120;

/** The gutter's width, for a chart this wide: a fifth of a phone's. */
export function gutterWidth(chartWidth: number): number {
  return chartWidth < COMPACT_CHART_WIDTH ? Math.max(64, 2 * Math.floor(chartWidth / 10)) : 134;
}

interface TagLayout { lines: { text: string; font: string }[]; height: number }

/** `parts` in as few lines as fit, broken only between parts. */
function wrap(parts: readonly string[], joint: string, fits: (text: string) => boolean): string[] {
  const lines: string[] = [];
  for (const part of parts) {
    const longer = lines.length ? `${lines.at(-1)}${joint}${part}` : part;
    if (lines.length && fits(longer)) lines[lines.length - 1] = longer;
    else {
      if (lines.length) lines[lines.length - 1] += joint.trimEnd();
      lines.push(part);
    }
  }
  return lines;
}

/**
 * How a tag is written in `width`: on one line when it fits, otherwise its names
 * over its price. Letters are never squeezed or stretched to fit; a line that is
 * still too long is set smaller, in proportion.
 */
function layoutTag(ctx: CanvasRenderingContext2D, tag: ChartTag, width: number, style: TagStyle, family: string, ratio: number): TagLayout {
  const weight = tag.bold ? 600 : 400;
  const font = (size: number) => `${weight} ${size * ratio}px ${family}`;
  const measure = (text: string, size: number) => {
    ctx.font = font(size);
    return ctx.measureText(text).width;
  };
  const line = (text: string, size: number) => {
    const wide = measure(text, size);
    return { text, font: font(wide > width ? size * (width / wide) : size) };
  };
  const fits = (text: string) => measure(text, style.smallest) <= width;
  // The column gap between name and price is the first thing to go.
  const whole = [tag.text, tag.text.replace('  ', ' ')].find(fits);
  const lines = whole || !tag.names || !tag.values
    ? [line(whole ?? tag.text, style.font)]
    : [
      ...wrap(tag.names, ' / ', fits).map((text) => line(text, style.nameFont)),
      ...wrap(tag.values, '–', fits).map((text) => line(text, style.font)),
    ];
  return { lines, height: (lines.length * style.lineHeight + 2 * style.inset) * ratio };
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
    const style = width / hr < WIDE_GUTTER ? COMPACT : WIDE;
    const left = style.left * hr;
    const boxWidth = width - left - style.right * hr;
    const layout = (tag: ChartTag) => layoutTag(ctx, tag, boxWidth - 2 * style.padding * hr, style, this.fontFamily, vr);
    this.drawLevels(scope, style.overhang * hr);

    const tags = mergeTags(this.overlay.lines).flatMap((line) => {
      const y = this.tagY(line, height, vr);
      return y == null ? [] : [{ y, color: line.color, tag: line.tag, fixed: line.anchored ?? false, ...layout(line.tag) }];
    });
    const pointed = this.pointer ? this.y(this.pointer.price, vr) : null;
    if (this.pointer && pointed != null && pointed >= 0 && pointed <= height) {
      // Last, so it is painted over the price now when both are at one place.
      tags.push({ y: pointed, color: this.pointer.tag.background ?? this.pointer.tag.color, tag: this.pointer.tag, fixed: true, ...layout(this.pointer.tag) });
    }
    const centres = placeTags(tags.map(({ y, height: size, fixed }) => ({ y, size, fixed })), height, TAG_GAP * vr);
    // Fixed tags last: nothing may cover the price now.
    [...tags.keys()].sort((one, other) => Number(tags[one].fixed) - Number(tags[other].fixed)).forEach((index) => {
      const centre = centres[index];
      if (centre == null) return;
      const { y, color, tag } = tags[index];
      if (Math.abs(centre - y) > LEADER_FROM * vr) this.drawLeader(ctx, color, y, centre, style.overhang * hr, left, vr);
      const top = Math.round(centre - tags[index].height / 2);
      if (tag.background) {
        ctx.fillStyle = tag.background;
        ctx.beginPath();
        ctx.roundRect(left, top, boxWidth, Math.round(tags[index].height), TAG_RADIUS * vr);
        ctx.fill();
      }
      ctx.fillStyle = tag.color;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      tags[index].lines.forEach(({ text, font }, row) => {
        ctx.font = font;
        ctx.fillText(text, left + style.padding * hr, top + (style.inset + (row + 0.5) * style.lineHeight + 1) * vr);
      });
    });
  }

  /** Where a level's tag belongs, or `null` while the level is out of view. */
  private tagY(line: ChartLine, height: number, ratio: number): number | null {
    const y = this.y(line.price, ratio);
    if (y == null) return null;
    if (!line.range) return y < 0 || y > height ? null : y;
    // A zone reaching past the edge of the view is still there to be named.
    const top = this.y(line.range.high, ratio);
    const bottom = this.y(line.range.low, ratio);
    return top == null || bottom == null || bottom < 0 || top > height ? null : Math.min(Math.max(y, 0), height);
  }

  /** From a tag that had to move, back to the price it is about. */
  private drawLeader(ctx: CanvasRenderingContext2D, color: string, y: number, centre: number, from: number, to: number, ratio: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, ratio);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(to, centre);
    ctx.stroke();
  }
}
