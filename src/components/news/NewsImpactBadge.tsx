import type { NewsImpact } from '@/src/lib/news/types';
import { NEWS_IMPACT_VIEW } from './news-impact';

export function NewsImpactBadge({ impact }: { impact: NewsImpact }) {
  const view = NEWS_IMPACT_VIEW[impact];
  return (
    <span
      data-testid="news-impact"
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] ${view.className}`}
    >
      <span className="sr-only">ผลกระทบ: </span>{view.label}
    </span>
  );
}
