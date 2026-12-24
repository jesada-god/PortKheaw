'use client';

import { ChevronRight } from 'lucide-react';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import type { endAtPrice } from '@/src/lib/stock-detail/mini-chart-view';

/** The last three months at a glance; the whole block opens the full chart. */
export function MiniPriceChart({ line, onOpen }: {
  line: NonNullable<ReturnType<typeof endAtPrice>>;
  onOpen: () => void;
}) {
  const { points, changePercent } = line;
  const closes = points.map((point) => point.close);
  const min = Math.min(...closes);
  const span = Math.max(...closes) - min || 1;
  const path = closes
    .map((close, index) => `${(index / (closes.length - 1) * 100).toFixed(2)},${(4 + (1 - (close - min) / span) * 92).toFixed(2)}`)
    .join(' ');
  const flat = Math.abs(changePercent) < 0.05;
  const tone = flat ? 'var(--flat)' : changePercent > 0 ? 'var(--positive)' : 'var(--negative)';
  const change = `${flat ? '' : changePercent > 0 ? '+' : '-'}${Math.abs(changePercent).toFixed(1)}%`;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="mini-price-chart"
      aria-label={`กราฟ 3 เดือน เปลี่ยนแปลง ${change} เปิดกราฟเต็ม`}
      className="block w-full min-w-0 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      <span className="flex items-center justify-between gap-3 text-sm">
        <span className="text-[var(--text-secondary)]">
          3 เดือน <span className="font-semibold tabular-nums" style={{ color: tone }}>{change}</span>
        </span>
        <span className="flex items-center gap-0.5 text-xs text-[var(--text-muted)]">
          ดูกราฟเต็ม<ChevronRight aria-hidden="true" size={14} />
        </span>
      </span>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false" className="mt-3 block h-28 w-full lg:h-40">
        <polygon points={`0,100 ${path} 100,100`} fill={tone} opacity="0.1" />
        <polyline points={path} fill="none" stroke={tone} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="mt-2 flex justify-between text-xs tabular-nums text-[var(--text-muted)]">
        <span>{formatThaiDateOnly(points[0]!.date)}</span>
        <span>{formatThaiDateOnly(points.at(-1)!.date)}</span>
      </span>
    </button>
  );
}
