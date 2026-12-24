import type { NewsImpact } from '@/src/lib/news/types';

/** The four impact labels. The word carries the meaning; the colour repeats it. */
export const NEWS_IMPACT_VIEW: Record<NewsImpact, { label: string; className: string }> = {
  positive: { label: 'บวก', className: 'bg-[var(--positive-soft)] text-[var(--positive)]' },
  negative: { label: 'ลบ', className: 'bg-[var(--negative-soft)] text-[var(--negative)]' },
  mixed: { label: 'ผสม', className: 'bg-[var(--caution-soft)] text-[var(--caution)]' },
  unclear: { label: 'ยังไม่ชัด', className: 'bg-[var(--flat-soft)] text-[var(--flat)]' },
};
