import { describe, expect, it, vi } from 'vitest';
import type { ChartOverlay } from './chart-levels';
import { LevelPrimitive, TAG_SPACING, gutterWidth } from './level-primitive';

const RATIO = 2;

/** Draws one side of the primitive on a stand-in canvas and returns what was painted. */
function draw(overlay: ChartOverlay, side: 'plot' | 'gutter', width: number, pointer: number | null = null) {
  const primitive = new LevelPrimitive();
  primitive.attached({ series: { priceToCoordinate: (price: number) => 400 - price }, requestUpdate: vi.fn() } as never);
  primitive.setOverlay(overlay);
  if (pointer != null) primitive.setPointer({ price: pointer, tag: { text: 'pointer', color: '#000', background: '#fff' } });
  const texts: { text: string; x: number; y: number }[] = [];
  const rights: number[] = [];
  const strokes: number[] = [];
  const context = {
    fillRect: (x: number, _y: number, w: number) => rights.push(x + w), fillText: (text: string, x: number, y: number) => texts.push({ text, x, y }),
    lineTo: (_x: number, y: number) => strokes.push(y), roundRect: (x: number, _y: number, w: number) => rights.push(x + w),
    beginPath: vi.fn(), moveTo: vi.fn(), stroke: vi.fn(), fill: vi.fn(), setLineDash: vi.fn(),
  };
  const [view] = side === 'plot' ? primitive.paneViews() : primitive.priceAxisPaneViews();
  const target = { useBitmapCoordinateSpace: (run: (scope: unknown) => void) => run({ context, bitmapSize: { width: width * RATIO, height: 400 * RATIO }, horizontalPixelRatio: RATIO, verticalPixelRatio: RATIO }) };
  view.renderer()!.draw(target as never);
  return { texts, rights, strokes };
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
    expect([gutterWidth(350), gutterWidth(720)]).toEqual([126, 134]);
  });
});
