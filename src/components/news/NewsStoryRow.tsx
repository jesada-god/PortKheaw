import Link from 'next/link';
import type { NewsArticle } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import { NewsImpactBadge } from './NewsImpactBadge';
import { NewsThumbnail } from './NewsThumbnail';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--focus-ring)]';
const FRAME = {
  home: `press-row -mx-2 flex gap-3 rounded-[var(--radius-control)] px-2 py-3 ${FOCUS}`,
  card: `press-row flex gap-3 rounded-xl border border-slate-800 bg-[#151B28] p-3 hover:border-slate-700 ${FOCUS}`,
} as const;

/**
 * One story in a list, on Home and on the stock page alike.
 *
 * A summarised story opens our reading page. One still waiting, or that could
 * not be summarised, shows the publisher's headline and opens the publisher; with
 * no link either, it is plain text rather than a link to nowhere.
 */
export function NewsStoryRow({
  article,
  saveData,
  priority = false,
  variant,
  showTags = false,
}: {
  article: NewsArticle;
  saveData: boolean;
  priority?: boolean;
  variant: keyof typeof FRAME;
  showTags?: boolean;
}) {
  const home = variant === 'home';
  const tags = showTags ? [...article.symbols, ...(article.industries ?? [])].slice(0, 3) : [];
  const body = (
    <>
      <NewsThumbnail imageUrl={article.imageUrl} saveData={saveData} priority={priority} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          data-en={article.title}
          className={home
            ? 'line-clamp-3 text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]'
            : 'line-clamp-3 text-sm font-semibold leading-[var(--leading-thai)] text-slate-100'}
        >
          {article.titleTh ?? article.title}
        </span>
        {article.oneLiner && (
          <span
            data-testid="news-one-liner"
            className={home
              ? 'line-clamp-2 text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text-secondary)]'
              : 'line-clamp-2 text-xs leading-[var(--leading-thai)] text-slate-300'}
          >
            {article.oneLiner}
          </span>
        )}
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {article.impact && <NewsImpactBadge impact={article.impact} />}
          <span className={home ? 'home-caption min-w-0' : 'min-w-0 text-xs text-slate-500'}>
            {article.source} · {formatBangkokDateTime(article.publishedAt)}
          </span>
        </span>
        {tags.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <span key={tag} className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">{tag}</span>
            ))}
          </span>
        )}
      </span>
    </>
  );
  // No prefetch: a list of ten would otherwise open ten pages nobody asked for.
  if (article.titleTh) return <Link href={`/news/${article.id}`} prefetch={false} className={FRAME[variant]}>{body}</Link>;
  if (article.url) return <a href={article.url} target="_blank" rel="noopener noreferrer" className={FRAME[variant]}>{body}</a>;
  return <div className={FRAME[variant]}>{body}</div>;
}
