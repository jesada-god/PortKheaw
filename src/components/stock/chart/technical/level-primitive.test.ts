import { describe, expect, it, vi } from 'vitest';
import type { ChartOverlay } from './chart-levels';
import { LevelPrimitive, TAG_GAP, gutterWidth } from './level-primitive';

const RATIO = 2;
/** The height of a tag on one line, on a wide chart. */
const TAG_SPACING = 26 + TAG_GAP;

/** Draws one side of the primitive on a stand-in canvas and returns what was painted. */
function draw(overlay: ChartOverlay, side: 'plot' | 'gutter', width: number, pointer: number | null = null) {
  const primitive = new LevelPrimitive();
  primitive.attached({ series: { priceToCoordinate: (price: number) => 400 - price }, requestUpdate: vi.fn() } as never);
  primitive.setOverlay(overlay);
  if (pointer != null) primitive.setPointer({ price: pointer, tag: { text: 'pointer', color: '#000', background: '#fff' } });
  const texts: { text: string; x: number; y: number; font: string; squeezed: boolean }[] = [];
  const boxes: { top: number; bottom: number }[] = [];
  const leaders: [number, number][] = [];
  let from = 0;
  const rights: number[] = [];
  const strokes: number[] = [];
  const context = {
    fillRect: (x: number, _y: number, w: number) => rights.push(x + w), fillText: (text: string, x: number, y: number, limit?: number) => texts.push({ text, x, y, font: context.font, squeezed: limit !== undefined }),
    // Every character six tenths of the font size wide.
    font: '', measureText: (text: string) => ({ width: text.length * 0.6 * Number(/([\d.]+)px/.exec(context.font)![1]) }),
    moveTo: (_x: number, y: number) => { from = y; },
    lineTo: (_x: number, y: number) => { if (y === from) strokes.push(y); else leaders.push([from, y]); },
    roundRect: (x: number, y: number, w: number, h: number) => { rights.push(x + w); boxes.push({ top: y, bottom: y + h }); },
    beginPath: vi.fn(), stroke: vi.fn(), fill: vi.fn(), setLineDash: vi.fn(),
  };
  const [view] = side === 'plot' ? primitive.paneViews() : primitive.priceAxisPaneViews();
  const target = { useBitmapCoordinateSpace: (run: (scope: unknown) => void) => run({ context, bitmapSize: { width: width * RATIO, height: 400 * RATIO }, horizontalPixelRatio: RATIO, verticalPixelRatio: RATIO }) };
  view.renderer()!.draw(target as never);
  return { texts, rights, strokes, boxes, leaders };
}

const line = (id: string, price: number) => ({ id, price, color: '#fff', dashed: false, width: 1, tag: { text: id, color: '#fff', background: '#000' } });
const overlay: ChartOverlay = { bands: [{ id: 'z', low: 90, high: 100, fill: '#111', border: '#222' }], lines: [line('a', 200), line('b', 204)] };

describe('level primitive', () => {
  it('writes tags in the gutter only, so none can cover a bar', () => {
    expect(draw(overlay, 'plot', 600).texts).toEqual([]);
    const gutter = draw(overlay, 'gutter', gutterWidth(900));
    expect(gutter.texts.map((item) => item.text)).toEqual(['a', 'b']);
    expect(Math.max(...gutter.rights)).toBeLessThanOrEqual(134 * RATIO);
  });

  it('moves close tags apart while their lines stay at the real price', () => {
    const { texts, strokes } = draw(overlay, 'gutter', 134);
    expect(Math.abs(texts[0].y - texts[1].y)).toBeGreaterThanOrEqual(TAG_SPACING * RATIO);
    expect(strokes.map(Math.floor)).toEqual([400, 392]);
  });

  it('writes the price under the pointer on its line, and the level tags make room', () => {
    const { texts } = draw(overlay, 'gutter', 134, 202);
    const y = (id: string) => texts.find((item) => item.text === id)!.y;
    expect(y('pointer')).toBe(198 * RATIO + RATIO);
    expect(y('a') - y('pointer')).toBeGreaterThanOrEqual(TAG_SPACING * RATIO);
    expect(y('pointer') - y('b')).toBeGreaterThanOrEqual(TAG_SPACING * RATIO);
  });

  it('leaves out the tag of a level that is out of view', () => {
    expect(draw({ bands: [], lines: [line('far', 900)] }, 'gutter', 134).texts).toEqual([]);
  });

  it('uses the narrower gutter on a phone', () => {
    expect([gutterWidth(343), gutterWidth(361), gutterWidth(398), gutterWidth(720)]).toEqual([68, 72, 78, 134]);
    for (let width = 320; width < 480; width += 1) expect(gutterWidth(width)).toBeLessThanOrEqual(width * 0.2 + 1e-9);
  });

  it('ties a tag that had to move back to its real price, and only that one', () => {
    const { leaders, boxes } = draw(overlay, 'gutter', 134);
    expect(leaders.map(([price]) => price)).toEqual([400, 392]);
    leaders.forEach(([, centre], index) => expect(centre).toBeCloseTo((boxes[index].top + boxes[index].bottom) / 2, 0));
    expect(draw({ bands: [], lines: [line('a', 200), line('b', 300)] }, 'gutter', 134).leaders).toEqual([]);
  });

  it('keeps the tag of the price now on its line, however crowded it is', () => {
    const crowd = [line('a', 203), line('b', 201), { ...line('now', 200), anchored: true }, line('c', 199)];
    const { texts } = draw({ bands: [], lines: crowd }, 'gutter', gutterWidth(361));
    expect(texts.find((item) => item.text === 'now')!.y).toBe(200 * RATIO + RATIO);
  });

  it('breaks a long tag into lines on a phone instead of squeezing its letters', () => {
    const tag = { text: 'Call Wall / Max Pain  7.50', names: ['Call Wall', 'Max Pain'], values: ['7.50'], color: '#fff' };
    const range = { text: 'ในโซนรับ  154.30–172.80', names: ['ในโซนรับ'], values: ['154.30', '172.80'], color: '#fff' };
    const lines = [{ ...line('walls', 300), tag }, { ...line('zone', 100), tag: range }];
    const { texts } = draw({ bands: [], lines }, 'gutter', gutterWidth(361));
    expect(texts.map((item) => item.text)).toEqual(['Call Wall /', 'Max Pain', '7.50', 'ในโซนรับ', '154.30–', '172.80']);
    expect(texts.some((item) => item.squeezed)).toBe(false);
  });
});
