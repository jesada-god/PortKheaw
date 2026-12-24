'use client';

import { useState } from 'react';
import { METRICS, barLabel, barShapes, metricValue, readMetric, type Metric } from '@/src/lib/financials/overview';
import { NO_DATA, periodName } from '@/src/lib/financials/presentation';
import type { StatementPeriod } from '@/src/lib/financials/types';
import { cn } from '@/src/utils/cn';
import styles from './financials.module.css';

export const CHART_HEIGHT = 190;
const TONE = { up: 'text-[var(--positive)]', down: 'text-[var(--negative)]', flat: 'text-[var(--flat)]' } as const;

/** How wide a figure sets, in ems: digits are wide, points and commas narrow. */
const emWidth = (text: string) => [...text].reduce((sum, char) => sum + (/\d/.test(char) ? 0.58 : 0.32), 0);

/** One figure at a time, and the eight periods it can be read for. */
export function MetricChart({ history, shown, currency }: {
  history: StatementPeriod[];
  shown: StatementPeriod[];
  currency: string;
}) {
  const [metric, setMetric] = useState<Metric>('revenue');
  const [selected, setSelected] = useState(shown.at(-1)!.periodEnd);
  const period = shown.find((item) => item.periodEnd === selected) ?? shown.at(-1)!;
  const reading = readMetric(period, history, metric, currency);
  const { change } = reading;
  const shapes = barShapes(shown.map((item) => metricValue(item, metric)), CHART_HEIGHT);

  return (
    <div>
      <div role="group" aria-label="เลือกตัวเลข" className="flex flex-wrap gap-2">
        {METRICS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={metric === id}
            onClick={() => setMetric(id)}
            className={cn(
              'h-11 rounded-full px-[18px] text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
              metric === id ? 'bg-[var(--text)] text-[var(--bg)]' : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className={cn('mt-6', styles.readout)} aria-live="polite" data-testid="financials-reading">
        <p className="text-[15px] leading-6 text-[var(--text-muted)]">{reading.title}</p>
        <p className="flex min-h-[76px] flex-wrap items-baseline gap-x-2 text-[var(--text)]">
          {reading.number === null
            ? <span className="self-center text-[32px] font-semibold leading-tight">{NO_DATA}</span>
            : (
              <>
                <span className={styles.number} style={{ '--number-em': emWidth(reading.number) } as React.CSSProperties}>{reading.number}</span>
                {' '}<span className="text-[17px] font-medium">{reading.unit}</span>
              </>
            )}
        </p>
        <p className="mt-1 min-h-7 text-[17px] leading-7 text-[var(--text-muted)]">
          {change?.direction && <span className={cn('font-semibold tabular-nums', TONE[change.direction])}>{change.text}</span>}
          {change?.note && ` ${change.note}`}
          {reading.eps && <>{change ? ' · ' : ''}<span className="whitespace-nowrap">{reading.eps}</span></>}
        </p>
      </div>

      <div role="group" aria-label="เลือกงวด" className="mt-6 flex gap-2" data-testid="financials-chart">
        {shown.map((item, index) => {
          const active = item === period;
          const shape = shapes[index];
          const label = barLabel(item, index);
          const own = readMetric(item, history, metric, currency);
          return (
            <button
              key={item.periodEnd}
              type="button"
              aria-pressed={active}
              aria-label={`${periodName(item)} ${METRICS.find(({ id }) => id === metric)!.label} ${own.number === null ? NO_DATA : `${own.number} ${own.unit}`}`}
              onClick={() => setSelected(item.periodEnd)}
              className={cn(
                'min-w-0 flex-1 rounded-[10px] text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                // One or two bars across a whole screen would read as panels.
                shown.length < 5 && 'max-w-28',
              )}
            >
              <span className="relative block" style={{ height: CHART_HEIGHT }}>
                {shape ? (
                  <span
                    className={cn('absolute inset-x-0 rounded-[10px]', styles.bar)}
                    style={{ top: shape.top, height: shape.height, background: active ? 'var(--accent)' : 'var(--fin-bar)' }}
                  />
                ) : <span className="absolute inset-x-0 bottom-0 text-[13px] text-[var(--text-muted)]">–</span>}
              </span>
              <span className={cn('mt-2.5 block text-sm leading-5', active ? 'font-bold text-[var(--text)]' : 'text-[var(--text-muted)]')}>{label.name}</span>
              <span className="block h-5 text-[13px] leading-5 text-[var(--text-muted)]">{label.year}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
