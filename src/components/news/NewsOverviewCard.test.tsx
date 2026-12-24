import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { NewsOverviewCard } from './NewsOverviewCard';

it('shows the effects on the market, each with the stories behind it', () => {
  const html = renderToStaticMarkup(<NewsOverviewCard overview={{
    headline: 'ใจความหลัก', overview: 'ภาพรวม', overall_impact: 'mixed', watch_next: [], story_count: 4, generated_at: '2026-12-24T01:00:00.000Z',
    effects: [
      { area: 'หุ้นชิป', direction: 'positive', text: 'อาจได้แรงหนุน', basis: 'analysis', sources: [{ id: 'a', title: 'ข่าว A' }] },
      { area: 'น้ำมัน', direction: 'negative', text: 'ราคาลง', basis: 'source', sources: [{ id: 'b', title: 'ข่าว B' }] },
    ],
  }} />);
  expect(html).toContain('ผลกระทบต่อตลาด');
  expect(html).toContain('href="/news/a"');
  expect(html.split('วิเคราะห์โดย AI')).toHaveLength(2);
  expect(html).toContain('สรุปโดย AI จาก 4 ข่าว');
  expect(html).not.toContain('ต้องจับตา');
});
