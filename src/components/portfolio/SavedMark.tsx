'use client';

import { useEffect, useRef } from 'react';

/** Long enough to read two short lines, short enough not to be waited for. */
export const SAVED_MARK_MS = 700;

/**
 * The tick a form shows, in its own sheet, once the server has the row.
 *
 * Drawn in the accent and never in `--positive`: in this app green means a price went
 * up. Hidden from assistive technology on purpose, because the toast raised at the
 * same moment says the same thing and saying it twice is noise.
 */
export function SavedMark({ title, symbol, onDone }: { title: string; symbol?: string; onDone: () => void }) {
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  // Once per save: a live price re-rendering the page must not restart the wait.
  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), SAVED_MARK_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      aria-hidden="true"
      data-testid="saved-mark"
      onClick={onDone}
      className="absolute inset-0 z-20 flex cursor-pointer items-center justify-center p-6"
    >
      <div className="motion-fade-in absolute inset-0 bg-[var(--surface)] opacity-80" />
      <div className="motion-dialog-in relative flex max-w-full flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface-elevated)] px-8 py-6 text-center shadow-[var(--shadow)]">
        <span className="flex size-14 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)]">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.6 4.6L19 7.6" />
          </svg>
        </span>
        <span className="min-w-0 text-sm font-semibold leading-6 text-[var(--text)] [overflow-wrap:anywhere]">
          {title}
          {symbol && <strong className="block text-lg font-bold">{symbol}</strong>}
        </span>
      </div>
    </div>
  );
}
