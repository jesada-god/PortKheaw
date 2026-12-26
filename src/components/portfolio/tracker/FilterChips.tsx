'use client';

import { useLayoutEffect, useRef } from 'react';

export interface FilterChip {
  key: string;
  label: string;
}

/**
 * The horizontal chip rail that chooses which portfolio the screen is about.
 *
 * It is a tablist because that is what it is: one of the chips is always
 * selected and selecting another changes what the panel below shows. Arrow-key
 * roving is left to the browser's normal tab order rather than hand-rolled —
 * every chip is reachable, which is the part that matters, and a wrong roving
 * implementation is worse than none.
 *
 * `overflow-x-auto` on the rail with `min-w-0` above it is what keeps a long
 * list of portfolios from widening the page on a 320px handset.
 */
export function FilterChips({ items, value, onChange, label, className = '' }: {
  items: FilterChip[];
  value: string;
  onChange: (key: string) => void;
  label: string;
  className?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  // A portfolio opened from its card may sit off the end of the rail. Only the
  // rail scrolls: `scrollIntoView` would be free to move the page as well.
  useLayoutEffect(() => {
    const rail = railRef.current;
    const chip = rail?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!rail || !chip) return;
    const edge = rail.getBoundingClientRect();
    const box = chip.getBoundingClientRect();
    if (box.left < edge.left) rail.scrollLeft -= edge.left - box.left + 16;
    else if (box.right > edge.right) rail.scrollLeft += box.right - edge.right + 16;
  }, [value]);
  if (items.length === 0) return null;
  return <div
    ref={railRef}
    role="tablist"
    aria-label={label}
    className={`-mx-3 flex min-w-0 gap-2 overflow-x-auto px-3 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden ${className}`}
  >
    {items.map((item) => {
      const selected = item.key === value;
      return <button
        key={item.key}
        type="button"
        role="tab"
        aria-selected={selected}
        onClick={() => onChange(item.key)}
        className={`flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors ${selected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'}`}
      >
        <span className="max-w-48 truncate">{item.label}</span>
      </button>;
    })}
  </div>;
}
