import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { NewsArticleDetail } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import { NewsImpactBadge } from './NewsImpactBadge';

const BODY = 'text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

const compact = (value: string) => value.replace(/[\s.,"'“”]/g, '');
/** The same sentence twice, give or take spacing and punctuation. */
export function repeats(left: string, right: string): boolean {
  return compact(left) === compact(right);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="home-card min-w-0 p-4 md:p-5">
      <h2 className="mb-2 text-[length:var(--text-body)] font-bold leading-[var(--leading-thai)] text-[var(--text)]">{title}</h2>
      {children}
    </section>
  );
}

function AnalysisLabel() {
  return (
    <span className="inline-flex rounded-full bg-[var(--info-soft)] px-2 py-0.5 text-[length:var(--text-caption)] font-medium leading-[var(--leading-thai)] text-[var(--info)]">
      วิเคราะห์โดย AI
    </span>
  );
}

/** Every number on the page was checked against the story before it was stored. */
export function NewsReader({ article }: { article: NewsArticleDetail }) {
  const { summary } = article;
  const original = article.url && (
    <a
      href={article.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--accent)] underline underline-offset-4 ${FOCUS}`}
    >
      อ่านต้นฉบับที่ {article.source}<ExternalLink aria-hidden="true" size={16} />
    </a>
  );
  return (
    <article className="min-w-0 space-y-3 break-words" data-testid="news-reader">
      <header className="min-w-0 space-y-2 pb-2">
        <h1 data-en={article.title} className="text-[length:var(--text-title)] font-bold leading-[var(--leading-thai)] text-[var(--text)] md:text-[28px]">
          {summary?.title_th ?? article.title}
        </h1>
        {summary && !repeats(summary.one_liner, summary.title_th) && !repeats(summary.one_liner, summary.what_happened) && (
          <p className={BODY}>{summary.one_liner}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {summary && <NewsImpactBadge impact={summary.overall_impact} />}
          <span className="home-caption">{article.source} · {formatBangkokDateTime(article.publishedAt)}</span>
        </div>
      </header>

      {!summary && (
        <p className={`home-card p-4 ${BODY}`} data-testid="news-reader-pending">
          ข่าวนี้ยังไม่มีสรุปภาษาไทย{article.url ? ' อ่านต้นฉบับได้จากลิงก์ด้านล่าง' : ''}
        </p>
      )}

      {summary && (
        <>
          {summary.source_depth === 'limited' && (
            <p className="rounded-[var(--radius-control)] bg-[var(--warning-soft)] px-4 py-3 text-[length:var(--text-caption)] leading-[var(--leading-thai)] text-[var(--text)]" data-testid="news-limited">
              สรุปจากเนื้อหาย่อ อ่านฉบับเต็มที่ต้นทาง
            </p>
          )}

          <Section title="เกิดอะไรขึ้น">
            <p className={`whitespace-pre-line ${BODY}`}>{summary.what_happened}</p>
          </Section>

          {summary.key_numbers.length > 0 && (
            <Section title="ตัวเลขสำคัญ">
              <dl className="divide-y divide-[var(--hairline)]">
                {summary.key_numbers.map((item, index) => (
                  <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                    <dt className={`min-w-0 ${BODY}`}>{item.label}</dt>
                    <dd className="min-w-0">
                      <span className="text-[length:var(--text-body)] font-bold tabular-nums leading-[var(--leading-thai)] text-[var(--text)]">{item.value}</span>
                      {item.context && <span className="home-caption ml-2">{item.context}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {summary.why_it_matters && (
            <Section title="ทำไมถึงสำคัญ">
              <p className={`whitespace-pre-line ${BODY}`}>{summary.why_it_matters.text}</p>
              {summary.why_it_matters.basis === 'analysis' && <p className="mt-2"><AnalysisLabel /></p>}
            </Section>
          )}

          {summary.affected.length > 0 && (
            <Section title="ใครได้รับผล">
              <ul className="divide-y divide-[var(--hairline)]">
                {summary.affected.map((item, index) => (
                  <li key={index} className="space-y-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]">{item.name}</span>
                      {item.ticker && (
                        <Link href={`/stock/${encodeURIComponent(item.ticker)}`} prefetch={false} className={`text-[length:var(--text-caption)] font-semibold text-[var(--accent)] ${FOCUS}`}>
                          {item.ticker}
                        </Link>
                      )}
                      <NewsImpactBadge impact={item.direction} />
                      {item.basis === 'analysis' && <AnalysisLabel />}
                    </div>
                    <p className={BODY}>{item.reason}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {summary.watch_next.length > 0 && (
            <Section title="ต้องจับตา">
              <ul className={`list-disc space-y-1 pl-5 ${BODY}`}>
                {summary.watch_next.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            </Section>
          )}
        </>
      )}

      <Section title="แหล่งข่าวและลิงก์ต้นฉบับ">
        {summary && <p className={BODY}>{article.title}</p>}
        {original || <p className={BODY}>{article.source}</p>}
        {summary && <p className="home-caption mt-2">แปลและสรุปโดย AI อาจคลาดเคลื่อนจากต้นฉบับ และไม่ใช่คำแนะนำการลงทุน</p>}
      </Section>
    </article>
  );
}
