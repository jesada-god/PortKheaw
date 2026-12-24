'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { thaiBarDay } from '@/src/lib/analytics/trading-day';
import type { NewsPin } from '@/src/lib/news/chart-days';
import type { NewsArticle } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';

const PREVIEW = 3;
const BUTTON = 'min-h-9 rounded-md border border-slate-700 px-2.5 text-slate-300 disabled:opacity-40';

function Story({ article }: { article: NewsArticle }) {
  const title = article.titleTh ?? article.title;
  const link = 'text-slate-100 underline decoration-slate-600 underline-offset-2 hover:decoration-slate-300';
  return (
    <li className="py-2">
      <p className="text-xs font-semibold leading-relaxed text-slate-100">
        {article.titleTh ? <Link href={`/news/${article.id}`} prefetch={false} className={link}>{title}</Link>
          : article.url ? <a href={article.url} target="_blank" rel="noopener noreferrer" className={link}>{title}</a>
            : title}
      </p>
      {article.oneLiner && <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">{article.oneLiner}</p>}
      <p className="mt-0.5 text-[11px] text-slate-500">{article.source} · {formatBangkokDateTime(article.publishedAt)}</p>
    </li>
  );
}

/**
 * The line that explains the pins, and the stories of the pin that was tapped.
 * In flow below the plot, so it never covers a candle, and reachable without
 * touching the canvas.
 */
export function ChartNewsPanel({ status, pins, selected, weekly, onSelect, onRetry }: {
  status: 'loading' | 'ready' | 'error';
  pins: readonly NewsPin[];
  selected: NewsPin | null;
  weekly: boolean;
  onSelect(time: number | null): void;
  onRetry(): void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [expandedFor, setExpandedFor] = useState<number | null>(null);
  const selectedTime = selected?.time ?? null;
  useEffect(() => {
    if (selectedTime != null) panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [selectedTime]);

  const frame = 'border-t border-[#242733] px-3 py-1.5 text-[11px] text-slate-400';
  if (status === 'loading') return <p className={frame} data-testid="chart-news-status">กำลังโหลดข่าว…</p>;
  if (status === 'error') {
    return (
      <p role="status" className={frame} data-testid="chart-news-status">
        โหลดข่าวไม่สำเร็จ กราฟยังใช้ได้ตามปกติ <button type="button" className="ml-1 min-h-9 underline" onClick={onRetry}>ลองใหม่</button>
      </p>
    );
  }
  if (!pins.length) return <p className={frame} data-testid="chart-news-status">ยังไม่มีข่าวของหุ้นนี้ในช่วงที่แสดง</p>;
  if (!selected) {
    return (
      <p className={`${frame} flex flex-wrap items-center justify-between gap-2`} data-testid="chart-news-status">
        <span>จุดเหนือแท่งคือข่าวใน{weekly ? 'สัปดาห์' : 'วัน'}นั้น แตะเพื่ออ่าน</span>
        <button type="button" className={BUTTON} onClick={() => onSelect(pins.at(-1)!.time)}>ดูข่าวล่าสุด</button>
      </p>
    );
  }

  const index = pins.findIndex((pin) => pin.time === selected.time);
  const expanded = expandedFor === selected.time;
  const shown = expanded ? selected.articles : selected.articles.slice(0, PREVIEW);
  return (
    <div ref={panelRef} className={`${frame} scroll-mb-[var(--dock-clearance)] pb-3`} data-testid="chart-news-panel" role="region" aria-label="ข่าวบนกราฟ">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-white">
          ข่าวใน{weekly ? 'สัปดาห์' : 'วัน'}นั้น <span className="font-normal text-slate-400">· {thaiBarDay(selected.time)}{selected.hasResults && ' · มีข่าวงบ'}</span>
        </h4>
        <span className="flex gap-1.5">
          <button type="button" className={BUTTON} disabled={index <= 0} onClick={() => onSelect(pins[index - 1].time)} aria-label="ข่าวก่อนหน้า">ก่อนหน้า</button>
          <button type="button" className={BUTTON} disabled={index >= pins.length - 1} onClick={() => onSelect(pins[index + 1].time)} aria-label="ข่าวถัดไป">ถัดไป</button>
          <button type="button" className={BUTTON} onClick={() => onSelect(null)}>ปิด</button>
        </span>
      </div>
      <ul className="mt-1 divide-y divide-slate-800">{shown.map((article) => <Story key={article.id} article={article} />)}</ul>
      {selected.articles.length > shown.length && (
        <button type="button" className={BUTTON} onClick={() => setExpandedFor(selected.time)}>ดูอีก {selected.articles.length - shown.length} ข่าว</button>
      )}
      <p className="mt-1 text-slate-500">ข่าวหลังตลาดปิดนับเป็นวันซื้อขายถัดไป · ไม่ได้หมายความว่าข่าวทำให้ราคาขยับ</p>
    </div>
  );
}
