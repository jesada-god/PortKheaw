'use client';

import { CalendarOff } from 'lucide-react';
import { useExchangeClock } from '@/src/hooks/useExchangeClock';
import { usHolidayNotice } from '@/src/lib/market-overview/holiday-notice';

/** Why the US market is shut, or shuts early. Nothing at all on an ordinary day. */
export function MarketHolidayNotice({ now }: { now: string }) {
  const notice = usHolidayNotice(useExchangeClock(now, 60_000));
  if (!notice) return null;
  return (
    <div
      className="mb-4 flex min-w-0 gap-3 rounded-[var(--radius-panel)] bg-[var(--info-soft)] p-4 leading-[var(--leading-thai)]"
      data-testid="market-holiday-notice"
    >
      <CalendarOff size={20} aria-hidden="true" className="mt-1 shrink-0 text-[var(--info)]" />
      <div className="min-w-0">
        <p className="text-[length:var(--text-body)] font-semibold text-[var(--text)]">{notice.title}</p>
        {notice.about && <p className="text-[length:var(--text-body)] text-[var(--text-secondary)]">{notice.about}</p>}
        <p className="text-[length:var(--text-body)] text-[var(--text-secondary)]">{notice.detail}</p>
      </div>
    </div>
  );
}
