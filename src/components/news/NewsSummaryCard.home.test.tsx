// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NewsSummary } from '@/src/lib/news/summary-types';
import { NewsSummaryCard } from './NewsSummaryCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUMMARY: NewsSummary = {
  overview: 'Fed คงดอกเบี้ย ดอลลาร์อ่อนค่า',
  points: [
    { text: 'Fed คงดอกเบี้ยที่ 4.25% กดดันหุ้นกลุ่มธนาคาร', sourceIndex: 0 },
    { text: 'ASTS ร่วง 8% หลังเลื่อนการปล่อยดาวเทียม', sourceIndex: 1 },
  ],
  sources: [
    { title: 'Fed holds rates', source: 'Wire A', url: 'https://a.example/fed', publishedAt: '2026-12-24T01:00:00.000Z' },
    { title: 'ASTS delays launch', source: 'Wire B', url: 'https://b.example/asts', publishedAt: '2026-12-23T22:00:00.000Z' },
  ],
  generatedAt: '2026-12-24T02:00:00.000Z',
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

function render(holdingSymbols: string[] = []) {
  act(() => root.render(<NewsSummaryCard summary={SUMMARY} stale={false} variant="home" holdingSymbols={holdingSymbols} />));
  return container.querySelector('[data-testid="news-ai-summary"]')!;
}

describe('the Home news summary', () => {
  it('states its provenance in gray text, not a badge, and keeps the disclaimer', () => {
    const card = render();
    const provenance = card.querySelector('[data-testid="news-ai-provenance"]')!;
    expect(provenance.textContent).toBe('สรุปโดย AI จาก 2 ข่าว');
    expect(provenance.className).toContain('home-caption');
    expect(card.innerHTML).not.toContain('sky-');
    expect(card.textContent).toContain('ไม่ใช่คำแนะนำการลงทุน');
  });

  it('dates every point and links its number to the original', () => {
    const card = render();
    const items = card.querySelectorAll('li');
    expect(items).toHaveLength(2);
    const link = items[0].querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://a.example/fed');
    expect(link.textContent).toBe('[1]');
    expect(items[0].textContent).toContain('Wire A ·');
    // No second list of the same sources.
    expect(card.textContent).not.toContain('แหล่งที่มา');
  });

  it('puts news about the reader’s holdings first and renumbers in screen order', () => {
    const items = render(['ASTS']).querySelectorAll('li');
    expect(items[0].textContent).toContain('ASTS');
    expect(items[0].getAttribute('data-holding')).toBe('true');
    expect(items[0].querySelector('a')!.textContent).toBe('[1]');
    expect(items[0].querySelector('a')!.getAttribute('href')).toBe('https://b.example/asts');
  });
});
