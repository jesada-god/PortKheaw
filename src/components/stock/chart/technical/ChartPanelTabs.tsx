import type { ReactNode } from 'react';
import type { ChartPanelTab } from '@/src/lib/analytics/timeframe';

const TABS: readonly { id: ChartPanelTab; name: string }[] = [
  { id: 'clean', name: 'กราฟเปล่า' },
  { id: 'zone', name: 'โซน' },
  { id: 'plan', name: 'แผน' },
  { id: 'options', name: 'ออปชัน' },
];

/** The panel beside the chart. The tab that is open is also the one the chart draws. */
export function ChartPanelTabs({ tab, optionsAvailable, onSelect, children }: {
  tab: ChartPanelTab;
  /** False where nothing lists options: a tab that could never hold anything is not offered. */
  optionsAvailable: boolean;
  onSelect(tab: ChartPanelTab): void;
  children: ReactNode;
}) {
  return (
    <section aria-label="รายละเอียดบนกราฟ" className="min-w-0 flex-[1_1_min(340px,100%)] rounded-2xl bg-[var(--surface)] px-5 pb-5 pt-3.5 text-[15px] text-[var(--text)]" data-testid="chart-panel">
      <div className="mb-[18px] flex gap-1 rounded-xl bg-[var(--bg)] p-1">
        {TABS.filter((item) => item.id !== 'options' || optionsAvailable).map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === tab}
            onClick={() => onSelect(item.id)}
            data-testid={`chart-tab-${item.id}`}
            className={`min-h-11 flex-auto whitespace-nowrap px-1.5 rounded-[9px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] ${item.id === tab ? 'bg-[var(--surface-selected)] font-semibold text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`}
          >
            {item.name}
          </button>
        ))}
      </div>
      {children}
    </section>
  );
}
