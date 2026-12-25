'use client';

/** The few shapes every simulator view is built from. */
import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { MetricDisclosure } from './MetricDisclosure';

export const panel = 'min-w-0 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 md:p-5';
export const primaryButton = 'press inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50';
export const outlineButton = 'press inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-transparent px-3 py-2 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50';
export const chip = 'press inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50';
export const chipOn = 'border-transparent bg-[var(--accent)] text-[var(--accent-fg)]';
export const chipOff = 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]';

/**
 * One number on one line. The title itself opens the explanation, so a list of
 * ten numbers stays ten lines and still explains every one of them.
 */
export function MetricRow({ title, value, helper, toneClass = 'text-[var(--text)]', testId }: { title: string; value: ReactNode; helper?: string; toneClass?: string; testId?: string }) {
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-center gap-x-3 border-b border-[var(--hairline)] py-1 last:border-b-0" data-metric={title} data-testid={testId}>
    {helper
      ? <MetricDisclosure summary={title} iconAtEnd className="contents" triggerClassName="min-h-11 text-sm text-[var(--text-secondary)]" panelClassName="order-last col-span-2 pb-2 text-xs leading-relaxed text-[var(--text-muted)]">{helper}</MetricDisclosure>
      : <span className="flex min-h-11 items-center text-sm text-[var(--text-secondary)]">{title}</span>}
    <span className={`max-w-[11rem] break-words text-right text-sm font-bold tabular-nums sm:max-w-none ${toneClass}`}>{value}</span>
  </div>;
}

export function MetricGroup({ title, testId, summary, children }: { title: string; testId?: string; summary?: string; children: ReactNode }) {
  return <section className={panel} data-testid={testId}>
    <h3 className="text-base font-bold text-[var(--text)]">{title}</h3>
    {summary && <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{summary}</p>}
    <div className="mt-2">{children}</div>
  </section>;
}

/** A section that shows its headline number while closed and draws its body only once opened. */
export function Fold({ title, hint, testId, children }: { title: string; hint?: string; testId?: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <section className="min-w-0 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)]" data-testid={testId}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((shown) => !shown)} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] md:px-5">
      <span className="min-w-0 flex-1 text-sm font-bold text-[var(--text)]">{title}</span>
      {hint && <span className="max-w-[45%] text-right text-xs font-semibold tabular-nums text-[var(--text-muted)]">{hint}</span>}
      <ChevronDown aria-hidden="true" size={18} className={`shrink-0 text-[var(--text-muted)] motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    <div id={id} hidden={!open} className="min-w-0 px-4 pb-4 md:px-5">{open && children}</div>
  </section>;
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label} className="flex min-w-0 rounded-[var(--radius-control)] bg-[var(--surface-elevated)] p-1">
    {options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)} className={`press min-h-11 min-w-0 flex-1 rounded-[var(--radius-control)] px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${option.value === value ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)]'}`}>{option.label}</button>)}
  </div>;
}

export function RangeSlider({ label, value, min, max, valueText, onChange }: { label: string; value: number; min: number; max: number; valueText: string; onChange: (value: number) => void }) {
  return <input type="range" aria-label={label} aria-valuetext={valueText} min={min} max={max} value={Math.min(max, Math.max(min, value))} onChange={(event) => onChange(Number(event.target.value))} className="block h-11 w-full min-w-0 cursor-pointer accent-[var(--accent)]" />;
}
