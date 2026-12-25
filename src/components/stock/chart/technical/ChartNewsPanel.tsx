'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { thaiBarDay } from '@/src/lib/analytics/trading-day';
import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import type { NewsPin } from '@/src/lib/news/chart-days';
import type { NewsArticle } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';

const PREVIEW = 3;
const BUTTON = 'min-h-11 rounded-[10px] bg-[var(--surface-elevated)] px-3 text-sm disabled:opacity-40';

function Story({ article }: { article: NewsArticle }) {
  const title = article.titleTh ?? article.title;
  const link = 'underline decoration-[var(--border-strong)] underline-offset-2';
  return (
    <li className="py-2">
      <p className="text-sm font-semibold leading-relaxed">
        {article.titleTh ? <Link href={`/news/${article.id}`} prefetch={false} data-en={article.title} className={link}>{title}</Link>
          : article.url ? <a href={article.url} target="_blank" rel="noopener noreferrer" className={link}>{title}</a>
            : title}
      </p>
      {article.oneLiner && <p className="mt-0.5 text-sm leading-relaxed text-[var(--text-secondary)]">{article.oneLiner}</p>}
      <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">{article.source} · {formatBangkokDateTime(article.publishedAt)}</p>
    </li>
  );
}

/** The stories of the dot that was tapped. In flow below the plot, so it never covers a candle. */
export function ChartNewsPanel({ pins, selected, interval, onSelect }: {
  pins: readonly NewsPin[];
  selected: NewsPin;
  interval: CandleInterval;
  onSelect(time: number | null): void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [expandedFor, setExpandedFor] = useState<number | null>(null);
  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [selected.time]);

  const period = interval === 'Week' ? 'สัปดาห์' : interval === 'Month' ? 'เดือน' : 'วัน';
  const index = pins.findIndex((pin) => pin.time === selected.time);
  const shown = expandedFor === selected.time ? selected.articles : selected.articles.slice(0, PREVIEW);
  return (
    <section ref={panelRef} className="scroll-mb-[var(--dock-clearance)] px-4 text-sm" data-testid="chart-news-panel" aria-label="ข่าวบนกราฟ">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          ข่าวใน{period}นั้น <span className="font-normal text-[var(--text-secondary)]">· {thaiBarDay(selected.time, period === 'วัน' && interval !== '1D')}{selected.hasResults && ' · มีข่าวงบ'}</span>
        </h3>
        <span className="flex gap-1.5">
          <button type="button" className={BUTTON} disabled={index <= 0} onClick={() => onSelect(pins[index - 1].time)} aria-label="ข่าวก่อนหน้า">ก่อนหน้า</button>
          <button type="button" className={BUTTON} disabled={index >= pins.length - 1} onClick={() => onSelect(pins[index + 1].time)} aria-label="ข่าวถัดไป">ถัดไป</button>
          <button type="button" className={BUTTON} onClick={() => onSelect(null)}>ปิด</button>
        </span>
      </div>
      {selected.laterCount > 0 && (
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]" data-testid="chart-news-later">
          {selected.laterCount === selected.articles.length ? 'ข่าวเหล่านี้' : `${selected.laterCount} ข่าวแรก`}ออกหลังแท่งล่าสุด กราฟยังไม่มีแท่งของช่วงนั้น
        </p>
      )}
      <ul className="mt-1 divide-y divide-[var(--border)]">{shown.map((article) => <Story key={article.id} article={article} />)}</ul>
      {selected.articles.length > shown.length && (
        <button type="button" className={BUTTON} onClick={() => setExpandedFor(selected.time)}>ดูอีก {selected.articles.length - shown.length} ข่าว</button>
      )}
      <p className="mt-2 text-[13px] text-[var(--text-muted)]">ข่าวหลังตลาดปิดนับเป็นวันซื้อขายถัดไป · ไม่ได้หมายความว่าข่าวทำให้ราคาขยับ</p>
    </section>
  );
}
