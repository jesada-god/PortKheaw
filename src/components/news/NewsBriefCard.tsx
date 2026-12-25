import { Sparkles } from 'lucide-react';
import { Skeleton } from '@/src/components/ui/Skeleton';
import type { NewsBrief } from '@/src/lib/news/types';
import { formatBangkokDateTime } from '@/src/lib/presentation/datetime';
import { NewsImpactBadge } from './NewsImpactBadge';

/** What one stock's latest stories add up to, over its list. Nothing at all when there is none. */
export function NewsBriefCard({ symbol, brief, writing }: { symbol: string; brief: NewsBrief | null; writing: boolean }) {
  if (!brief && !writing) return null;
  return (
    <section
      data-testid="news-brief"
      aria-label={`สรุปข่าว ${symbol}`}
      aria-busy={writing}
      className="min-w-0 space-y-2 break-words rounded-xl border border-slate-700 bg-[#151B28] p-4"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Sparkles aria-hidden="true" size={16} className="shrink-0 text-[var(--accent)]" />
        <h3 className="text-sm font-semibold leading-[var(--leading-thai)] text-slate-300">
          <span>สรุปข่าว</span> <span>{symbol}</span>
        </h3>
        {brief && <NewsImpactBadge impact={brief.overall_impact} />}
      </div>
      {brief ? (
        <>
          <p className="text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-slate-100">{brief.headline}</p>
          <p className="text-sm leading-[var(--leading-thai)] text-slate-300">{brief.summary}</p>
          <p className="text-xs leading-[var(--leading-thai)] text-slate-500">
            สรุปโดย AI จาก {brief.story_count} ข่าว · {formatBangkokDateTime(brief.generated_at)} · ไม่ใช่คำแนะนำการลงทุน
          </p>
        </>
      ) : (
        <div aria-hidden="true" className="space-y-2">
          <Skeleton className="h-5 w-3/4 rounded" />
          <Skeleton className="h-4 w-full rounded" />
          <Skeleton className="h-4 w-2/3 rounded" />
        </div>
      )}
      {writing && (
        <p role="status" className="text-xs leading-[var(--leading-thai)] text-slate-400">
          {brief ? 'มีข่าวใหม่ กำลังอัปเดตสรุป' : 'กำลังสรุปข่าวล่าสุด'}
        </p>
      )}
    </section>
  );
}
