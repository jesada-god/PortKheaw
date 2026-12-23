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
