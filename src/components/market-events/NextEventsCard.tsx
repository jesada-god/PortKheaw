import Link from 'next/link';
import type { MarketEventsCardView } from '@/src/lib/market-events/card-view';
import type { MarketEventImportance } from '@/src/lib/market-events/types';
import { SeeAllLink } from '@/src/components/dashboard/overview-ui';

/** The calendar's red, amber and gray, as text. The word under the name says the same. */
const IMPORTANCE_TEXT: Record<MarketEventImportance, { name: string; label: string }> = {
  high: { name: 'text-[var(--negative)]', label: 'text-[var(--negative)]' },
  medium: { name: 'text-[var(--warning)]', label: 'text-[var(--warning)]' },
  low: { name: 'text-[var(--text)]', label: 'text-[var(--text-muted)]' },
};

/**
 * เหตุการณ์ถัดไป — the next three releases on Home, in Bangkok time.
 *
 * The month grid moved behind "ดูทั้งหมด" (`/market-events`): on Home a reader
 * wants to know what is coming and when, and a month of mostly empty cells
 * answered that more slowly than three lines do. Every string arrives built on
 * the server (`card-view.ts`), so the calendar file and the Intl formatters stay
 * out of the browser.
 *
 * Today's date is the one place on this card the brand colour appears.
 */
export function NextEventsCard({ view }: { view: MarketEventsCardView }) {
  return (
    <section className="min-w-0" data-testid="next-events-card">
      <div className="home-section-head">
        <h2 className="home-title min-w-0">เหตุการณ์ถัดไป</h2>
        <SeeAllLink href="/market-events" testId="market-events-all" />
      </div>
      <div className="home-card min-w-0 px-4 py-1">
        {view.next.length === 0 ? (
          <p className="py-3 text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]" data-testid="next-events-empty">
            {view.coverageNoteTh ?? 'ยังไม่มีกำหนดการถัดไปในปฏิทิน'}
          </p>
        ) : (
          <ol className="divide-y divide-[var(--hairline)]">
            {view.next.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/market-events?m=${item.dayKey.slice(0, 7)}&d=${item.dayKey}#${item.dayKey}`}
                  className="grid min-h-[var(--row-height)] grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  data-testid={`next-event-${item.id}`}
                >
                  <span className="min-w-0">
                    <span
                      className={`block whitespace-nowrap text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] ${
                        item.isToday ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                      }`}
                      data-today={item.isToday ? 'true' : undefined}
                    >
                      {item.dayLabelTh}
                    </span>
                    <span className="block whitespace-nowrap text-[length:var(--text-caption)] leading-[var(--leading-thai)] tabular-nums text-[var(--text-muted)]">
                      {item.timeLabelTh}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] ${IMPORTANCE_TEXT[item.importance].name}`}>
                      {item.nameTh}
                    </span>
                    <span className={`block text-[length:var(--text-caption)] leading-[var(--leading-thai)] ${IMPORTANCE_TEXT[item.importance].label}`}>
                      {item.importanceTh}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
