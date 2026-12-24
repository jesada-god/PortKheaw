import { describe, expect, it } from 'vitest';
import { buildChartLabelLines, priceLineLabels, type ChartPriceLineSpec } from './chart-labels';

const levels: ChartPriceLineSpec[] = [
  { id: 'current', price: 60.64, color: '#D4FF00', title: '', dashed: true, width: 2, axisLabel: true },
  { id: 'R1', price: 70.23, color: '#ff3b30', title: 'R1 แนวต้านที่ 1', width: 2 },
  { id: 'R2', price: 76.56, color: '#ff3b30d9', labelColor: '#ff3b30', title: 'R2 แนวต้านที่ 2', width: 2 },
  { id: 'S1', price: 60.29, color: '#00c57f', title: 'S1 แนวรับที่ 1', width: 2 },
];

describe('price-line labels', () => {
  it('puts R and S labels on the left with the shared novice-friendly name and real price', () => {
    const sr = priceLineLabels(levels, 2);
    expect(sr.map((line) => line.label)).toEqual([
      'R1 แนวต้านที่ 1  70.23',
      'R2 แนวต้านที่ 2  76.56',
      'S1 แนวรับที่ 1  60.29',
    ]);
    expect(sr.map((line) => line.price)).toEqual([70.23, 76.56, 60.29]);
    expect(sr.every((line) => line.side === 'left')).toBe(true);
  });

  it('prints nothing in the pane for a line its price-scale chip already names', () => {
    expect(priceLineLabels(levels, 2).some((line) => line.id === 'current')).toBe(false);
  });

  it('formats at the chart price precision rather than a fixed two digits', () => {
    expect(priceLineLabels([{ id: 'R1', price: 1.234567, color: '#f00', title: 'R1' }], 4)[0].label).toBe('R1  1.2346');
  });

  it('uses the opaque label colour when the stroke is drawn translucent', () => {
    const r2 = priceLineLabels(levels, 2).find((line) => line.id === 'R2');
    expect(r2?.labelColor).toBe('#ff3b30');
  });

  it('never restrokes a line the chart already owns', () => {
    expect(priceLineLabels(levels, 2).every((line) => line.drawLine === false)).toBe(true);
  });

  it('drops a level with no usable price instead of labelling a fabricated one', () => {
    expect(priceLineLabels([{ id: 'R1', price: Number.NaN, color: '#f00', title: 'R1' }], 2)).toEqual([]);
  });
});

describe('the combined label layer', () => {
  it('leaves the right edge, where the newest candle is, to the candles', () => {
    expect(buildChartLabelLines({ priceLines: levels, pricePrecision: 2 }).map((line) => [line.id, line.side]))
      .toEqual([['R1', 'left'], ['R2', 'left'], ['S1', 'left']]);
  });

  it('gives every label a unique id so the collision pass cannot pair them up wrongly', () => {
    const lines = buildChartLabelLines({
      priceLines: levels,
      pricePrecision: 2,
    });
    expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length);
  });
});
