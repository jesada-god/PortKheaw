import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { MarketEventsCardView } from '@/src/lib/market-events/card-view';
import { NextEventsCard } from './NextEventsCard';

it.each([
  ['high', '--negative'], ['medium', '--warning'], ['low', null],
] as const)('colours the name and the label of a %s release', (importance, token) => {
  const item = {
    id: 'x', importance, importanceTh: 'ระดับ', nameTh: 'ชื่อ', dayKey: '2027-01-08',
    dayLabelTh: 'ศุกร์ 8 ม.ค.', timeLabelTh: '20:30 น.', isToday: false,
  };
  const html = renderToStaticMarkup(
    <NextEventsCard view={{ next: [item], coverageNoteTh: null } as unknown as MarketEventsCardView} />,
  );
  expect(html.match(/--(negative|warning)/g) ?? []).toEqual(token ? [token, token] : []);
});
