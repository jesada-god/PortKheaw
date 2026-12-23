import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { alt: string }) => <img alt={props.alt} />,
}));

import { DashboardGreeting, greetingFor } from './DashboardGreeting';

describe('DashboardGreeting', () => {
  it('greets by the Bangkok hour', () => {
    expect(greetingFor(6)).toBe('สวัสดีตอนเช้า');
    expect(greetingFor(13)).toBe('สวัสดีตอนบ่าย');
    expect(greetingFor(18)).toBe('สวัสดีตอนเย็น');
    expect(greetingFor(23)).toBe('สวัสดี');
    expect(greetingFor(2)).toBe('สวัสดี');
  });

  it('reads the clock in Asia/Bangkok, not the server zone', () => {
    // 01:30 UTC is 08:30 in Bangkok.
    const html = renderToStaticMarkup(<DashboardGreeting now={new Date('2026-12-23T01:30:00Z')} />);
    expect(html).toContain('สวัสดีตอนเช้า');
    expect(html).toContain('23 ธันวาคม 2569');
  });

  it('states no financial figure and keeps Kheaw decorative', () => {
    const html = renderToStaticMarkup(<DashboardGreeting now={new Date('2026-12-23T08:00:00Z')} />);
    const text = html.replace(/<[^>]*>/g, ' ');
    expect(text).not.toMatch(/\d+\.\d+|%|USD|THB/);
    expect(html).toContain('aria-hidden="true"');
  });
});

vi.mock('@/src/hooks/usePortfolioPrivacy', () => ({
  usePortfolioPrivacy: () => ({ visible: globalThis.__pkVisible !== false, toggleVisibility() {} }),
}));

declare global {
  var __pkVisible: boolean | undefined;
}

import { greetingMascotState, motionForMascot } from './DashboardGreeting';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';

function summary(over: Partial<PortfolioSummary>): PortfolioSummary {
  return {
    holdings: [{ marketValue: 100, todayChange: 1 }],
    optionPositions: [],
    todayChange: 1,
    todayChangePercent: 1.2,
    totalGainPercent: 5,
    ...over,
  } as unknown as PortfolioSummary;
}

describe('DashboardGreeting — Kheaw wears the portfolio mood', () => {
  it('a green day hops, a red day droops, a flat day sways', () => {
    expect(motionForMascot(greetingMascotState(summary({ todayChangePercent: 1.2 })))).toBe('up');
    expect(motionForMascot(greetingMascotState(summary({ todayChangePercent: -4, todayChange: -4 })))).toBe('down');
    expect(motionForMascot(greetingMascotState(summary({ todayChangePercent: 0.1, todayChange: 0.1 })))).toBe('calm');
  });

  it('shows the mood sticker and its line from real data', () => {
    globalThis.__pkVisible = true;
    const html = renderToStaticMarkup(<DashboardGreeting summary={summary({ todayChangePercent: 1.2 })} />);
    expect(html).toContain('02_gain_soft_wink.png');
    expect(html).toContain('data-mood="up"');
    expect(html).toContain('data-mood-variant="gain"');
  });

  it('privacy mode hides the mood: brand mark, calm, no line', () => {
    globalThis.__pkVisible = false;
    const html = renderToStaticMarkup(<DashboardGreeting summary={summary({ todayChangePercent: -8, todayChange: -8 })} />);
    globalThis.__pkVisible = true;
    expect(html).toContain('kheaw-mark.png');
    expect(html).not.toContain('06_loss_heavy_cry');
    expect(html).not.toContain('overview-greeting-mood');
    expect(html).toContain('data-mood="calm"');
  });
});
