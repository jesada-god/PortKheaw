import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { NewsArticleDetail, NewsSummary } from '@/src/lib/news/types';
import { NewsReader } from './NewsReader';

const summary: NewsSummary = {
  title_th: 'พาดหัวไทย', one_liner: 'ใจความเดียว', what_happened: 'บริษัทรายงานงบ',
  key_numbers: [{ label: 'รายได้', value: '46.7 พันล้านดอลลาร์', context: null }],
  why_it_matters: { text: 'อาจกระทบกลุ่มชิป', basis: 'analysis' },
  affected: [{ name: 'NVIDIA', ticker: 'NVDA', direction: 'positive', reason: 'รายได้เพิ่ม', basis: 'source' }],
  watch_next: ['แผนการผลิต'], overall_impact: 'positive', us_market_relevance: 'high', source_depth: 'full',
};
const render = (changes: Partial<NewsSummary> | null = {}, article: Partial<NewsArticleDetail> = {}) => renderToStaticMarkup(
  <NewsReader article={{
    id: '1', title: 'Original headline', source: 'benzinga', publishedAt: '2026-12-24T01:00:00.000Z',
    url: 'https://publisher.com/1', imageUrl: null, symbols: ['NVDA'], summary: changes && { ...summary, ...changes }, ...article,
  }} />,
);
const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]+)/g)].map((match) => match[1]);
const count = (html: string, text: string) => html.split(text).length - 1;

describe('the reading page', () => {
  it('keeps the agreed order', () => {
    expect(headings(render())).toEqual([
      'เกิดอะไรขึ้น', 'ตัวเลขสำคัญ', 'ทำไมถึงสำคัญ', 'ใครได้รับผล', 'ต้องจับตา', 'แหล่งข่าวและลิงก์ต้นฉบับ',
    ]);
  });
  it('drops the whole section when there is nothing in it', () => {
    expect(headings(render({ key_numbers: [], why_it_matters: null, affected: [], watch_next: [] })))
      .toEqual(['เกิดอะไรขึ้น', 'แหล่งข่าวและลิงก์ต้นฉบับ']);
  });
  it('prints a repeated sentence once', () => {
    expect(count(render({ one_liner: 'บริษัท รายงานงบ.', what_happened: 'บริษัทรายงานงบ' }), 'รายงานงบ')).toBe(1);
  });
  it('labels analysis, and only analysis', () => {
    expect(count(render(), 'วิเคราะห์โดย AI')).toBe(1);
    expect(render({ why_it_matters: { text: 'x', basis: 'source' } })).not.toContain('วิเคราะห์โดย AI');
  });
  it('says when only an excerpt was available', () => {
    expect(render({ source_depth: 'limited' })).toContain('สรุปจากเนื้อหาย่อ อ่านฉบับเต็มที่ต้นทาง');
    expect(render()).not.toContain('สรุปจากเนื้อหาย่อ');
  });
  it('shows the original headline and link when there is no summary', () => {
    const html = render(null);
    expect(html).toContain('Original headline');
    expect(html).toContain('href="https://publisher.com/1"');
    expect(headings(html)).toEqual(['แหล่งข่าวและลิงก์ต้นฉบับ']);
  });
  it('has no dead link when the story has none', () => {
    expect(render({ affected: [] }, { url: null })).not.toContain('<a ');
  });
  it('escapes whatever the text contains', () => {
    expect(render({ what_happened: '<script>alert(1)</script>' })).not.toContain('<script>');
  });
});
