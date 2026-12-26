'use client';

export type TrackerView = 'assets' | 'portfolios';

/**
 * How the list right below is grouped: by what is owned, or by where it is kept.
 * It changes that list and nothing else, so it lives in the list's own heading.
 */
export function ViewToggle({ value, onChange }: {
  value: TrackerView;
  onChange: (value: TrackerView) => void;
}) {
  return <div
    role="tablist"
    aria-label="จัดกลุ่มรายการ"
    className="inline-flex shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5"
    data-testid="tracker-view-toggle"
  >
    {([
      ['assets', 'ตามประเภท'],
      ['portfolios', 'ตามพอร์ต'],
    ] as const).map(([key, label]) => <button
      key={key}
      type="button"
      role="tab"
      aria-selected={value === key}
      onClick={() => onChange(key)}
      className={`min-h-10 whitespace-nowrap rounded-lg px-3 text-xs font-bold transition-colors ${value === key
        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text)]'}`}
    >{label}</button>)}
  </div>;
}
