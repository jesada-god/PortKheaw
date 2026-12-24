/**
 * What the price chart draws besides the bars: which bands and lines, in which
 * colour, and what each tag in the right-hand gutter says.
 *
 * Pure on purpose, so all of it can be asserted without a canvas. A line always
 * sits at its real price; `scale` changes the text of a tag and nothing else.
 */

import type { HistogramSpec, LineSpec } from '@/src/lib/analytics/institutional-sr/overlay-spec';
import type { StrikeLine } from '@/src/lib/analytics/chart-layers/strike-lines';
import type { OptionsSrResult } from '@/src/lib/analytics/options-sr';
import type { SRZone, ZoneOrigin, ZoneRole, ZoneTradePlan } from '@/src/lib/analytics/supply-demand';
import { formatPrice } from '@/src/utils/format';

export interface ChartTag {
  text: string;
  color: string;
  /** Painted behind the text; absent for a plain tag. */
  background?: string;
  bold?: boolean;
}

export interface ChartLine {
  id: string;
  price: number;
  color: string;
  dashed: boolean;
  /** CSS pixels; 0 draws the tag alone. */
  width: number;
  tag: ChartTag;
  /** Kept in view however far it is from the bars. */
  pinned?: boolean;
}

export interface ChartBand {
  id: string;
  low: number;
  high: number;
  fill: string;
  border: string;
}

export interface ChartOverlay {
  bands: readonly ChartBand[];
  lines: readonly ChartLine[];
  /** VPVR columns, anchored to the right edge of the plot. */
  histogram?: HistogramSpec;
}

export const EMPTY_OVERLAY: ChartOverlay = { bands: [], lines: [] };

export interface LevelText {
  /** The chart's own precision, so a tag never invents digits. */
  precision: number;
  /** Shown price ÷ chart price: 1, or the exchange rate. */
  scale?: number;
}

export interface LevelColors {
  /** The theme's body text, mixed in so a colour reads on light and dark. */
  text: string;
  accent: string;
  /** Text on the accent. */
  accentText: string;
}

type Rgb = readonly [number, number, number];
export const RESISTANCE_RGB: Rgb = [238, 90, 79];
export const SUPPORT_RGB: Rgb = [33, 184, 131];
export const CALL_COLOR = '#4a9fd1';
export const PUT_COLOR = '#d9952f';
export const COST_LINE_COLOR = '#7f98f5';
/** A wall further than this from the price would only squeeze the bars. */
export const OPTIONS_MAX_DISTANCE_PCT = 20;
export const BAND_FILL_ALPHA = 0.2;
export const SELECTED_FILL_ALPHA = 0.34;

const rgba = (rgb: Rgb, alpha: number) => `rgba(${rgb.join(', ')}, ${alpha})`;

/** Theme tokens are written as hex, but a registered one is read back as `rgb(…)`. */
function parseColor(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/**
 * The level's colour pulled towards the text colour, further on a light surface
 * where the bright hues are hard to read. The canvas cannot run `color-mix`.
 */
export function tagColor(color: Rgb | string, text: string): string {
  const from = typeof color === 'string' ? parseColor(color) : color;
  const to = parseColor(text);
  if (!from) return String(color);
  if (!to) return `rgb(${from.join(', ')})`;
  const share = to[0] + to[1] + to[2] < 382 ? 0.5 : 0.25;
  return `rgb(${from.map((channel, index) => Math.round(channel * (1 - share) + to[index] * share)).join(', ')})`;
}

/** Two spaces read as a column gap without a separator. */
function tagText(name: string, price: number, { precision, scale = 1 }: LevelText): string {
  const shown = price * scale;
  // The gutter has room for seven figures; past 10,000 the decimals are noise.
  return `${name}  ${formatPrice(shown, { precision: shown >= 10_000 ? 0 : precision })}`;
}

/** The side a zone acts on. Price standing inside one is on the side it was born on. */
export function zoneSide(zone: { role: ZoneRole; origin: ZoneOrigin }): 'supply' | 'demand' {
  return zone.role === 'active' ? zone.origin : zone.role;
}

/** `ต้าน 1`, `รับ 2`; a zone the price is inside has no rank to give. */
export function zoneShortName(zone: { role: ZoneRole; origin: ZoneOrigin; rank: number }): string {
  const side = zoneSide(zone) === 'supply' ? 'ต้าน' : 'รับ';
  return zone.role === 'active' ? `ใน${side}` : `${side} ${zone.rank}`;
}

/** The edge price would meet first. */
export function zoneNearEdge(zone: { role: ZoneRole; low: number; high: number }, price: number | null): number {
  if (zone.role === 'supply') return zone.low;
  if (zone.role === 'demand') return zone.high;
  return price != null && price - zone.low < zone.high - price ? zone.low : zone.high;
}

/**
 * The nearest zone on each side is a band; the rest are one dashed line at the
 * edge facing price, so six zones never paint over the bars. The zone picked in
 * the panel is always a band, and stronger.
 */
export function buildZoneLevels(input: {
  zones: readonly SRZone[];
  selectedId: string | null;
  price: number | null;
  text: LevelText;
  colors: LevelColors;
}): ChartOverlay {
  const bands: ChartBand[] = [];
  const lines: ChartLine[] = [];
  for (const zone of input.zones) {
    const selected = zone.id === input.selectedId;
    const solid = selected || zone.role === 'active' || zone.rank === 1;
    const rgb = zoneSide(zone) === 'supply' ? RESISTANCE_RGB : SUPPORT_RGB;
    const alpha = selected ? SELECTED_FILL_ALPHA : BAND_FILL_ALPHA;
    const edge = zoneNearEdge(zone, input.price);
    if (solid) {
      bands.push({ id: `zone-${zone.id}`, low: zone.low, high: zone.high, fill: rgba(rgb, alpha), border: rgba(rgb, selected ? 1 : 0.7) });
    }
    lines.push({
      id: `zone-${zone.id}`,
      price: edge,
      color: rgba(rgb, 0.6),
      dashed: true,
      // A band already has its edges.
      width: solid ? 0 : 1,
      pinned: selected,
      tag: {
        text: tagText(zoneShortName(zone), edge, input.text),
        color: tagColor(rgb, input.colors.text),
        ...(solid ? { background: rgba(rgb, alpha), bold: true } : {}),
      },
    });
  }
  return { bands, lines };
}

export function buildPlanLevels(plan: ZoneTradePlan | null, text: LevelText, colors: LevelColors): ChartLine[] {
  if (!plan || plan.status !== 'ready') return [];
  const line = (id: string, name: string, price: number, color: Rgb | string): ChartLine => ({
    id,
    price,
    color: typeof color === 'string' ? color : rgba(color, 0.75),
    dashed: false,
    width: 1,
    tag: { text: tagText(name, price, text), color: typeof color === 'string' ? color : tagColor(color, colors.text) },
  });
  return [
    ...plan.targets.slice(0, 2).map((target, index) => line(`plan-target-${index + 1}`, `เป้า ${index + 1}`, target.price, SUPPORT_RGB)),
    line('plan-entry', 'เข้า', plan.entry, colors.text),
    line('plan-stop', 'stop', plan.stop, RESISTANCE_RGB),
  ];
}

/** How far a level is from the price, in % of the price. */
export function distancePct(level: number, price: number): number {
  return ((level - price) / price) * 100;
}

export function buildOptionLevels(result: OptionsSrResult | null, price: number | null, text: LevelText, colors: LevelColors): ChartLine[] {
  if (result?.status !== 'available' || !price) return [];
  const levels = [
    { id: 'options-call-wall', name: 'Call Wall', level: result.callWall, color: CALL_COLOR },
    { id: 'options-max-pain', name: 'Max Pain', level: result.maxPain, color: null },
    { id: 'options-put-wall', name: 'Put Wall', level: result.putWall, color: PUT_COLOR },
  ];
  return levels.flatMap(({ id, name, level, color }) => {
    if (!level || Math.abs(distancePct(level.price, price)) > OPTIONS_MAX_DISTANCE_PCT) return [];
    // A strike is written as it is listed: 145, 132.5. Converted, it is a price again.
    const converted = level.price * (text.scale ?? 1);
    const precision = converted === level.price ? (Number.isInteger(level.price) ? 0 : text.precision) : converted >= 1_000 ? 0 : text.precision;
    return [{
      id, price: level.price, color: color ?? colors.text, dashed: false, width: 1,
      tag: { text: tagText(name, level.price, { ...text, precision }), color: color ? tagColor(color, colors.text) : colors.text },
    }];
  });
}

/** Lines the reader sent here from the options page, dashed to tell them from the walls. */
export function buildDrawnLevels(drawn: readonly StrikeLine[], text: LevelText, colors: LevelColors): ChartLine[] {
  return drawn.map((line) => {
    const side = line.optionType === 'call' ? 'Call' : 'Put';
    const name = !line.id.startsWith('expected-move:') ? side : line.id.endsWith(':upper') ? 'กรอบบน' : 'กรอบล่าง';
    const color = line.optionType === 'call' ? CALL_COLOR : PUT_COLOR;
    return {
      id: `drawn-${line.id}`, price: line.price, color, dashed: true, width: 1,
      tag: { text: tagText(name, line.price, text), color: tagColor(color, colors.text) },
    };
  });
}

export function currentPriceLine(price: number | null, text: LevelText, colors: LevelColors): ChartLine[] {
  if (price == null || !Number.isFinite(price)) return [];
  return [{
    id: 'current', price, color: colors.accent, dashed: true, width: 1, pinned: true,
    tag: { text: tagText('ราคา', price, text), color: colors.accentText, background: colors.accent, bold: true },
  }];
}

export function costLine(averageCost: number, text: LevelText, colors: LevelColors): ChartLine {
  return {
    id: 'cost', price: averageCost, color: COST_LINE_COLOR, dashed: false, width: 1,
    tag: { text: tagText('ทุน', averageCost, text), color: tagColor(COST_LINE_COLOR, colors.text) },
  };
}

/** POC / VAH / VAL of the visible bars, with the price each one is at. */
export function volumeProfileLevels(lines: readonly LineSpec[], text: LevelText, colors: LevelColors): ChartLine[] {
  return lines.map((line) => ({
    id: line.id, price: line.price, color: colors.text, dashed: line.dashed, width: 1,
    tag: { text: tagText(line.label, line.price, text), color: colors.text },
  }));
}

/** The bars keep at least this share of the price axis. */
const MIN_BARS_SHARE = 0.4;

/**
 * The price range that shows the bars and the levels drawn with them.
 *
 * Levels join from the nearest outwards. One so far away that the bars would
 * shrink into a strip is left out of view, unless the reader picked it.
 */
export function fitPriceRange(bars: { minValue: number; maxValue: number }, overlay: ChartOverlay): { minValue: number; maxValue: number } {
  const wanted = [
    ...overlay.lines.map((line) => ({ low: line.price, high: line.price, pinned: line.pinned ?? false })),
    ...overlay.bands.map((band) => ({ low: band.low, high: band.high, pinned: overlay.lines.some((line) => line.id === band.id && line.pinned) })),
  ];
  const reach = (item: { low: number; high: number }) => Math.max(bars.minValue - item.low, item.high - bars.maxValue, 0);
  const span = bars.maxValue - bars.minValue;
  let { minValue, maxValue } = bars;
  for (const item of [...wanted].sort((left, right) => reach(left) - reach(right))) {
    const low = Math.min(minValue, item.low);
    const high = Math.max(maxValue, item.high);
    if (!item.pinned && span < (high - low) * MIN_BARS_SHARE) continue;
    minValue = low;
    maxValue = high;
  }
  return { minValue, maxValue };
}

/**
 * Tag positions, top to bottom, at least `spacing` apart and inside `height`.
 *
 * Each tag moves as little as possible: neighbours that collide share the shift
 * around their own middle. Only the tag moves; its line stays at its price.
 */
export function spreadTags(positions: readonly number[], height: number, spacing: number): number[] {
  const order = positions.map((y, index) => ({ y, index })).sort((left, right) => left.y - right.y || left.index - right.index);
  // With the spacing taken out, "far enough apart" becomes "not decreasing".
  const groups: { sum: number; count: number }[] = [];
  order.forEach(({ y }, slot) => {
    groups.push({ sum: y - slot * spacing, count: 1 });
    while (groups.length > 1 && mean(groups.at(-2)!) > mean(groups.at(-1)!)) {
      const last = groups.pop()!;
      const previous = groups.at(-1)!;
      previous.sum += last.sum;
      previous.count += last.count;
    }
  });
  const top = spacing / 2;
  const bottom = Math.max(top, height - spacing / 2 - (order.length - 1) * spacing);
  const placed = new Array<number>(positions.length);
  let slot = 0;
  for (const group of groups) {
    for (let step = 0; step < group.count; step += 1, slot += 1) {
      placed[order[slot].index] = Math.min(Math.max(mean(group), top), bottom) + slot * spacing;
    }
  }
  return placed;
}

/**
 * The same, but every tag keeps clear of one that must not move: the price under
 * the pointer. The tags nearest it step aside, over or under it.
 */
export function spreadTagsAround(positions: readonly number[], height: number, spacing: number, fixed: number): number[] {
  const order = positions.map((y, index) => ({ y, index })).sort((left, right) => left.y - right.y || left.index - right.index);
  const roomAbove = Math.max(0, Math.floor((fixed - spacing / 2) / spacing));
  const roomBelow = Math.max(0, Math.floor((height - fixed - spacing / 2) / spacing));
  const wanted = order.filter(({ y }) => y < fixed).length;
  const above = Math.min(Math.max(wanted, order.length - roomBelow), roomAbove);
  const under = fixed + spacing / 2;
  const ys = order.map(({ y }) => y);
  const centres = [
    ...spreadTags(ys.slice(0, above), fixed - spacing / 2, spacing),
    ...spreadTags(ys.slice(above).map((y) => y - under), height - under, spacing).map((y) => y + under),
  ];
  const placed = new Array<number>(positions.length);
  order.forEach(({ index }, slot) => { placed[index] = centres[slot]; });
  return placed;
}

const mean = (group: { sum: number; count: number }) => group.sum / group.count;
