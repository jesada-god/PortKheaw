import { calendarDaysUntil } from '@/src/lib/analytics/earnings/normalize';
import type { EarningsSchedule } from '@/src/lib/analytics/earnings/types';
import { exchangeSessionDate, US_EQUITY_TIMEZONE } from '@/src/lib/market-data/session';
import type { NextReport } from './FinancialsSection';

/** Counted from New York's date right now, as the summary card counts it. */
export function nextReportOf(earnings: EarningsSchedule | null, confirmed: boolean, now: string): NextReport | null {
  if (earnings?.status !== 'available') return null;
  const today = exchangeSessionDate(now, US_EQUITY_TIMEZONE);
  const daysAway = (today ? calendarDaysUntil(today, earnings.reportDate) : null) ?? earnings.daysToEarnings;
  return daysAway >= 0 ? { date: earnings.reportDate, daysAway, confirmed } : null;
}
