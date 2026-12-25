import { memo, type ReactNode } from 'react';

/**
 * Holds the last thing it showed while `when` is true. A page usually clears the
 * record it was editing in the same breath as closing the dialog, and the sheet
 * would otherwise slide away blank, or titled "undefined".
 */
export const Frozen = memo(
  function Frozen({ children }: { when: boolean; children: ReactNode }) { return <>{children}</>; },
  (_, next) => next.when,
);

/** Says "this can be pulled down". The close button is still the labelled way out. */
export function SheetGrip() {
  return (
    <span
      aria-hidden="true"
      data-testid="sheet-grip"
      className="pointer-events-none absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-[var(--border-strong)] sm:hidden"
    />
  );
}
