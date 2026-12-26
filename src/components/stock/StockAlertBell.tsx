'use client';

import Link from 'next/link';
import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import { STOCK_ALERTS_CHANGED, type StockAlertsChange } from '@/src/lib/stock-context/alerts-changed';

/**
 * The way from a stock to its alerts, filled while any of them is switched on.
 * `active` is `null` when they could not be read, and then nothing is claimed.
 */
export function StockAlertBell({ symbol, active }: { symbol: string; active: number | null }) {
  const [count, setCount] = useState(active);
  useEffect(() => {
    const onChange = (event: Event) => {
      const { symbol: changed, delta } = (event as CustomEvent<StockAlertsChange>).detail;
      if (changed === symbol) setCount((previous) => (previous === null ? null : Math.max(0, previous + delta)));
    };
    window.addEventListener(STOCK_ALERTS_CHANGED, onChange);
    return () => window.removeEventListener(STOCK_ALERTS_CHANGED, onChange);
  }, [symbol]);
  const on = count !== null && count > 0;
  const label = on ? `การแจ้งเตือนของ ${symbol} เปิดอยู่ ${count} รายการ`
    : count === null ? `การแจ้งเตือนของ ${symbol}` : `ตั้งการแจ้งเตือน ${symbol}`;
  return (
    <Link
      href={`/alerts?symbol=${encodeURIComponent(symbol)}`}
      aria-label={label}
      data-testid="stock-alert-bell"
      className={`flex min-h-11 min-w-11 items-center justify-center ${on ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
    >
      <Bell size={20} fill={on ? 'currentColor' : 'none'} />
    </Link>
  );
}
