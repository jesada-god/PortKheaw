import { renderToString } from 'react-dom/server';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { MarketSignalResult } from '@/src/lib/analytics/market-signal/types';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { CASES } from '@/scripts/qa/market-signal-zone-bar-cases';
import { evidenceRows } from './AnalysisSignal';
import { CHART_HEIGHT, frameCloses, LABEL_STRIP, layoutFrameChart, shortMoney } from './frame-chart';
import { MarketSignalSection } from './MarketSignalSection';

vi.stubGlobal('React', React);

const day = (index: number) => `2026-11-${String(index + 1).padStart(2, '0')}`;
const points = (closes: number[]) => closes.map((close, index) => ({ date: day(index), close }));

describe('the closes the chart draws', () => {
  it('ends at the judged close and never past its day', () => {
    expect(frameCloses(points([10, 11, 12, 13, 14, 15]), day(4), 14)).toEqual([10, 11, 12, 13, 14]);
    // The judged bar has not reached the small chart's own cache yet.
    expect(frameCloses(points([10, 11, 12, 13]), day(4), 14)).toEqual([10, 11, 12, 13, 14]);
  });

  it('draws no line when the same day has two different closes, or too few days', () => {
    expect(frameCloses(points([10, 11, 12, 13, 14]), day(4), 15)).toBeNull();
    expect(frameCloses(points([10, 11]), day(2), 12)).toBeNull();
    expect(frameCloses(null, day(2), 12)).toBeNull();
  });
});

describe('the chart scale', () => {
  const inside = [120, 130, 125, 140, 150, 138];
  it.each([
    ['inside', inside, 138],
    ['above', [120, 150, 170, 190], 190],
    ['far above', [120, 150, 300, 400], 400],
    ['below', [140, 120, 100, 90], 90],
    ['out and back both ways', [90, 200, 95, 140], 140],
  ])('keeps every close on screen and out of both label strips: %s', (_name, closes, last) => {
    const layout = layoutFrameChart({ closes, lower: 116, upper: 162, last });
    for (const { y } of [...layout.points, { y: layout.lastY }]) {
      expect(y).toBeGreaterThanOrEqual(LABEL_STRIP);
      expect(y).toBeLessThanOrEqual(CHART_HEIGHT - LABEL_STRIP);
    }
    // One scale: the edges sit between the closes on either side of them.
    expect(layout.upperY).toBeLessThan(layout.lowerY);
    closes.forEach((close, index) => {
      expect(layout.points[index].y < layout.upperY).toBe(close > 162);
      expect(layout.points[index].y > layout.lowerY).toBe(close < 116);
    });
    expect(layout.points.at(-1)!.y).toBeCloseTo(layout.lastY);
  });

  it('puts ยังไม่ชัด only where the line does not run', () => {
    const layout = layoutFrameChart({ closes: inside, lower: 116, upper: 162, last: 138 });
    const label = layout.flatLabel!;
    expect(label.y).toBeGreaterThan(layout.upperY);
    expect(label.y + 22).toBeLessThan(layout.lowerY);
    // A close every step from edge to edge leaves nowhere to write.
    const busy = Array.from({ length: 60 }, (_, index) => index % 2 ? 161 : 117);
    expect(layoutFrameChart({ closes: busy, lower: 116, upper: 162, last: 117 }).flatLabel).toBeNull();
  });

  it('writes money the way the page reads it', () => {
    expect(shortMoney(161.96, 'USD')).toBe('$161.96');
    expect(shortMoney(5261.9, 'THB')).toBe('฿5,261.90');
    expect(shortMoney(0.1234, 'USD')).toBe('$0.1234');
  });
});

type Available = Extract<MarketSignalResult, { status: 'available' }>;
const available = CASES.map((entry) => entry.result).filter((result): result is Available => result.status === 'available');

const markup = (result: MarketSignalResult | null, props: Partial<React.ComponentProps<typeof MarketSignalSection>> = {}, tier: 'basic' | 'elite' = 'elite') => renderToString(
  <EntitlementProvider tier={tier} authenticated trialOffer="used">
    <MarketSignalSection variant="analysis" result={result} currency="USD" {...props} />
  </EntitlementProvider>,
).replaceAll('<!-- -->', '');

describe('the Analysis tab signal', () => {
  it('counts each reading once, with the bar the engine uses', () => {
    const base = available[0];
    const part = (normalizedScore: number | null) => ({ ...base.scoreBreakdown.emaTrend, normalizedScore });
    const rows = evidenceRows({
      metrics: { ...base.metrics, adx14: 35.4 },
      scoreBreakdown: { ...base.scoreBreakdown, emaTrend: part(-0.2), priceStructure: part(0.19), trendStrength: part(0.6), momentum: part(null) },
    });
    expect(rows.map((row) => row.side)).toEqual(['down', 'flat', 'up', 'none']);
    expect(rows[2].label).toBe('ฝั่งที่นำ (ADX 35.4)');
  });

  it('draws every fixture without a broken number, an ISO date or a second disclaimer', () => {
    expect(available.length).toBeGreaterThan(5);
    for (const result of available) {
      const html = markup(result, { closes: null, livePrice: 1 });
      expect(html).not.toMatch(/NaN|undefined|Infinity|\d{4}-\d{2}-\d{2}|คำแนะนำซื้อขาย/);
      expect(html).toContain('ราคาต้องไปถึงไหนถึงจะชัด');
      expect(html.match(/data-side=/g)).toHaveLength(4);
    }
  });

  it('says – when there are no edges, and what is missing when there is no signal', () => {
    const { zones: _zones, ...withoutZones } = available[0];
    expect(markup(withoutZones as Available)).toContain('data-testid="frame-chart-empty"');
    expect(markup(null)).toContain('ยังโหลดไม่ได้');
    expect(markup(available[0], {}, 'basic')).toContain('data-testid="technical-outlook-locked"');
  });

  it('converts the line and both edges with one rate', () => {
    const result = available.find((item) => item.zones)!;
    const zones = result.zones!;
    const closes = [5, 4, 3, 2, 1].map((back) => ({
      date: new Date(Date.parse(zones.referenceDate.slice(0, 10)) - back * 86_400_000).toISOString().slice(0, 10),
      close: zones.referenceClose,
    }));
    const line = (html: string) => /data-testid="frame-chart-line" points="([^"]+)"/.exec(html)?.[1];
    const usd = markup(result, { closes });
    const thb = markup(result, { closes, currency: 'THB', priceScale: 30 });
    expect(line(usd)).toBeTruthy();
    expect(line(thb)).toBe(line(usd));
    expect(thb).toContain(shortMoney(zones.upperTrigger * 30, 'THB'));
  });
});
