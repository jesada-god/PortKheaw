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
  /** The whole tag on one line; also what a screen reader is given. */
  text: string;
  /** The same in pieces, so a narrow gutter can break it and equal prices can share it. */
  names?: readonly string[];
  /** One price, or the low and high edge of a zone. */
  values?: readonly string[];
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
  /** The tag never leaves its line; the others step aside. */
  anchored?: boolean;
  /** The tag speaks for this whole band, not only for `price`. */
  range?: { low: number; high: number };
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
function joinTag(names: readonly string[], values: readonly string[]): Pick<ChartTag, 'text' | 'names' | 'values'> {
  return { text: `${names.join(' / ')}  ${values.join('–')}`, names, values };
}

function tagText(name: string, price: number | readonly number[], { precision, scale = 1 }: LevelText): Pick<ChartTag, 'text' | 'names' | 'values'> {
  return joinTag([name], [price].flat().map((value) => {
    const shown = value * scale;
    // The gutter has room for seven figures; past 10,000 the decimals are noise.
    return formatPrice(shown, { precision: shown >= 10_000 ? 0 : precision });
  }));
}

/** The side a zone acts on. Price standing inside one is on the side it was born on. */
export function zoneSide(zone: { role: ZoneRole; origin: ZoneOrigin }): 'supply' | 'demand' {
  return zone.role === 'active' ? zone.origin : zone.role;
}

/** `ต้าน 1`, `รับ 2`; a zone the price is inside has no rank to give. */
export function zoneShortName(zone: { role: ZoneRole; origin: ZoneOrigin; rank: number }): string {
  const side = zoneSide(zone) === 'supply' ? 'ต้าน' : 'รับ';
  return zone.role === 'active' ? `ในโซน${side}` : `${side} ${zone.rank}`;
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
      // Inside a zone neither edge alone says where the price stands.
      ...(zone.role === 'active' ? { range: { low: zone.low, high: zone.high } } : {}),
      tag: {
        ...tagText(zoneShortName(zone), zone.role === 'active' ? [zone.low, zone.high] : edge, input.text),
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
    tag: { ...tagText(name, price, text), color: typeof color === 'string' ? color : tagColor(color, colors.text) },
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
      tag: { ...tagText(name, level.price, { ...text, precision }), color: color ? tagColor(color, colors.text) : colors.text },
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
      tag: { ...tagText(name, line.price, text), color: tagColor(color, colors.text) },
    };
  });
}

export function currentPriceLine(price: number | null, text: LevelText, colors: LevelColors): ChartLine[] {
  if (price == null || !Number.isFinite(price)) return [];
  return [{
    id: 'current', price, color: colors.accent, dashed: true, width: 1, pinned: true, anchored: true,
    tag: { ...tagText('ราคา', price, text), color: colors.accentText, background: colors.accent, bold: true },
  }];
}

export function costLine(averageCost: number, text: LevelText, colors: LevelColors): ChartLine {
  return {
    id: 'cost', price: averageCost, color: COST_LINE_COLOR, dashed: false, width: 1,
    tag: { ...tagText('ทุน', averageCost, text), color: tagColor(COST_LINE_COLOR, colors.text) },
  };
}

/** POC / VAH / VAL of the visible bars, with the price each one is at. */
export function volumeProfileLevels(lines: readonly LineSpec[], text: LevelText, colors: LevelColors): ChartLine[] {
  return lines.map((line) => ({
    id: line.id, price: line.price, color: colors.text, dashed: line.dashed, width: 1,
    tag: { ...tagText(line.label, line.price, text), color: colors.text },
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
 * Lines whose tags would print the same price share one tag: `Call Wall / Max
 * Pain  7.50`. The price now lends the shared tag its place and its colour. Only
 * tags are shared; every line is still drawn.
 */
export function mergeTags(lines: readonly ChartLine[]): ChartLine[] {
  const merged: ChartLine[] = [];
  const byPrice = new Map<number, number>();
  for (const line of lines) {
    const { names, values } = line.tag;
    // A zone's range is not a price, so nothing is equal to it.
    const price = names && values?.length === 1 ? Number(values[0].replaceAll(',', '')) : Number.NaN;
    const at = byPrice.get(price);
    if (Number.isNaN(price) || at === undefined) {
      if (!Number.isNaN(price)) byPrice.set(price, merged.length);
      merged.push(line);
      continue;
    }
    const first = merged[at];
    const [lead, other] = line.anchored ? [line, first] : [first, line];
    // `8` beside `8.00`: the fuller spelling is the one that fits both.
    const value = [lead.tag.values![0], other.tag.values![0]].sort((left, right) => right.length - left.length)[0];
    const style = lead.tag.background || !other.tag.background ? lead.tag : other.tag;
    merged[at] = { ...lead, tag: { ...style, ...joinTag([...lead.tag.names!, ...other.tag.names!], [value]) } };
  }
  return merged;
}

export interface TagSlot {
  /** Where the tag's own price is. */
  y: number;
  /** The tag's height. */
  size: number;
  /** Stays on its price; every other tag keeps clear of it. */
  fixed?: boolean;
}

/**
 * The middle of each tag, inside `height` and at least `gap` apart; `null` for a
 * tag there is no room for.
 *
 * Fixed tags stay at their price. The rest keep their order and move as little as
 * possible in total. A tag crosses to the other side of a fixed one only when its
 * own side is full: a stop under the price should not be read above it. Only the
 * tag moves; its line stays at its price.
 */
export function placeTags(slots: readonly TagSlot[], height: number, gap: number): (number | null)[] {
  const placed: (number | null)[] = slots.map(({ y, size, fixed }) => (fixed ? Math.max(size / 2, Math.min(y, height - size / 2)) : null));
  const blocks = slots.flatMap(({ size, fixed }, index) => (fixed ? [{ at: placed[index]!, from: placed[index]! - size / 2, to: placed[index]! + size / 2 }] : []))
    .sort((left, right) => left.from - right.from);
  const rooms: Room[] = [];
  let from = 0;
  let above = -Infinity;
  for (const block of blocks) {
    rooms.push({ from, to: block.from - gap, above, below: block.at });
    above = block.at;
    from = Math.max(from, block.to + gap);
  }
  rooms.push({ from, to: height, above, below: Infinity });

  let free = slots.map((slot, index) => ({ ...slot, index })).filter((slot) => !slot.fixed)
    .sort((left, right) => left.y - right.y || left.index - right.index);
  const centre = blocks.length ? (blocks[0].from + blocks[0].to) / 2 : height / 2;
  for (;;) {
    const best = splitOver(free, rooms, gap);
    if (best) {
      free.forEach(({ index }, order) => { placed[index] = best.centres[order]; });
      return placed;
    }
    // Too many to fit: the level furthest from the price is the one least missed.
    const furthest = free.reduce((far, slot) => (Math.abs(slot.y - centre) > Math.abs(far.y - centre) ? slot : far));
    free = free.filter((slot) => slot !== furthest);
  }
}

/** A stretch free of fixed tags, and where the fixed tags on either side of it are. */
interface Room { from: number; to: number; above: number; below: number }
/** Costs more than any shift inside a chart could. */
const WRONG_SIDE = 1e9;

interface Placement { centres: number[]; cost: number }

/** The cheapest way to share `slots`, in order, between the rooms left by the fixed tags. */
function splitOver(slots: readonly TagSlot[], rooms: readonly Room[], gap: number): Placement | null {
  const [room, ...others] = rooms;
  if (!others.length) return placeInRoom(slots, room, gap);
  let best: Placement | null = null;
  for (let count = 0; count <= slots.length; count += 1) {
    const here = placeInRoom(slots.slice(0, count), room, gap);
    // One more tag only needs more room.
    if (!here) break;
    const rest = splitOver(slots.slice(count), others, gap);
    if (rest && (!best || here.cost + rest.cost < best.cost)) {
      best = { centres: [...here.centres, ...rest.centres], cost: here.cost + rest.cost };
    }
  }
  return best;
}

/** Neighbours that collide share the shift around their own middle. */
function placeInRoom(slots: readonly TagSlot[], room: Room, gap: number): Placement | null {
  if (!slots.length) return { centres: [], cost: 0 };
  // With the tags' own heights taken out, "far enough apart" becomes "not decreasing".
  const offsets: number[] = [];
  let used = 0;
  for (const { size } of slots) {
    offsets.push(used + size / 2);
    used += size + gap;
  }
  const slack = room.to - room.from - (used - gap);
  if (slack < 0) return null;
  const groups: { sum: number; count: number }[] = [];
  slots.forEach(({ y }, order) => {
    groups.push({ sum: y - offsets[order], count: 1 });
    while (groups.length > 1 && mean(groups.at(-2)!) > mean(groups.at(-1)!)) {
      const last = groups.pop()!;
      groups.at(-1)!.sum += last.sum;
      groups.at(-1)!.count += last.count;
    }
  });
  const starts = groups.flatMap((group) => new Array<number>(group.count).fill(Math.min(Math.max(mean(group), room.from), room.from + slack)));
  const centres = starts.map((start, order) => start + offsets[order]);
  const cost = centres.reduce((sum, at, order) => {
    const { y } = slots[order];
    return sum + (at - y) ** 2 + (y < room.above || y > room.below ? WRONG_SIDE : 0);
  }, 0);
  return { centres, cost };
}

const mean = (group: { sum: number; count: number }) => group.sum / group.count;
