import Link from 'next/link';
import type { NewsOverview } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import { NewsImpactBadge } from './NewsImpactBadge';

const BODY = 'text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]';
const HEADING = 'text-[length:var(--text-body)] font-bold leading-[var(--leading-thai)] text-[var(--text)]';

/** What the stored stories add up to, over the Home list. */
export function NewsOverviewCard({ overview }: { overview: NewsOverview }) {
  return (
    <article className="home-card min-w-0 space-y-4 break-words p-4 md:p-5" data-testid="news-overview">
      <header className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className={HEADING}>ภาพรวมข่าวตลาด</h3>
          <NewsImpactBadge impact={overview.overall_impact} />
        </div>
        <p className={HEADING}>{overview.headline}</p>
        <p className={BODY}>{overview.overview}</p>
      </header>
      <section className="min-w-0">
        <h4 className={HEADING}>ผลกระทบต่อตลาด</h4>
        <ul className="divide-y divide-[var(--hairline)]">
          {overview.effects.map((effect, index) => (
            <li key={index} className="min-w-0 space-y-1 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]">{effect.area}</span>
                <NewsImpactBadge impact={effect.direction} />
                {effect.basis === 'analysis' && <span className="home-caption">วิเคราะห์โดย AI</span>}
              </div>
              <p className={BODY}>{effect.text}</p>
              {effect.sources.map((source) => (
                <Link
                  key={source.id}
                  href={`/news/${source.id}`}
                  prefetch={false}
                  className="flex min-h-11 min-w-0 items-center text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--accent)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] md:min-h-8"
                >
                  <span className="line-clamp-2 min-w-0">{source.title}</span>
                </Link>
              ))}
            </li>
          ))}
        </ul>
      </section>
      {overview.watch_next.length > 0 && (
        <section>
          <h4 className={HEADING}>ต้องจับตา</h4>
          <ul className={`list-disc space-y-1 pl-5 ${BODY}`}>
            {overview.watch_next.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </section>
      )}
      <p className="home-caption">
        สรุปโดย AI จาก {overview.story_count} ข่าว · {formatBangkokDateTime(overview.generated_at)} · ไม่ใช่คำแนะนำการลงทุน
      </p>
    </article>
  );
}
