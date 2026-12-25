'use client';

import React, { useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogA11y } from '@/src/hooks/useDialogA11y';
import { Frozen, SheetGrip } from './overlay-parts';
import { useOverlayMotion } from './useOverlayMotion';

interface ResponsiveDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  labelledBy?: string;
}

const subscribeToHydration = () => () => undefined;

/**
 * Viewport-owned dialog shared by data-source and explanation surfaces.
 *
 * The portal is deliberately absent from both the server render and the first
 * client render. It can only appear after hydration and an explicit open state,
 * so SSR markup stays deterministic while the overlay escapes card clipping.
 */
export function ResponsiveDialog({
  isOpen,
  onClose,
  title,
  children,
  labelledBy,
}: ResponsiveDialogProps) {
  const generatedTitleId = `dialog-title-${useId().replaceAll(':', '')}`;
  const titleId = labelledBy ?? generatedTitleId;
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogA11y(isOpen, onClose, closeRef);
  const { present, closing, opening, layerRef, scrimRef, layerProps, dragProps } = useOverlayMotion({ isOpen, close: onClose, closeDisabled: false, panelRef: dialogRef });
  const mounted = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );

  if (!mounted || !present) return null;

  return createPortal(
    <div
      {...layerProps}
      ref={layerRef}
      className="fixed inset-0 z-[100] flex items-end justify-center overflow-hidden p-3 sm:items-center"
      style={{
        paddingTop: 'max(12px, env(safe-area-inset-top))',
        paddingRight: 'max(12px, env(safe-area-inset-right))',
        paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(12px, env(safe-area-inset-left))',
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      data-testid="dialog-backdrop"
    >
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="motion-fade-in pointer-events-none fixed inset-0 bg-[var(--overlay)]"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="motion-sheet-in motion-sheet-in--dialog relative flex max-h-[min(calc(100dvh-24px),100%)] w-[calc(100vw-24px)] max-w-[min(35rem,100%)] min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-[var(--shadow)]"
      >
        <Frozen key={opening} when={closing}>
          <div
            {...dragProps}
            className="sheet-handle relative flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2"
          >
            <SheetGrip />
            <h2 id={titleId} className="min-w-0 break-words font-bold text-[var(--text)] [overflow-wrap:anywhere]">
              {title}
            </h2>
            <button
              ref={closeRef}
              type="button"
              aria-label="ปิดหน้าต่าง"
              onClick={onClose}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <X aria-hidden="true" size={19} />
            </button>
          </div>
          <div data-overlay-body className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4 break-words [overflow-wrap:anywhere]">
            {children}
          </div>
        </Frozen>
      </div>
    </div>,
    document.body,
  );
}
