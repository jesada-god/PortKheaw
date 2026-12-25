'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/src/utils/cn';
import { useDialogA11y } from '@/src/hooks/useDialogA11y';
import { Frozen, SheetGrip } from './overlay-parts';
import { useOverlayMotion } from './useOverlayMotion';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  closeDisabled?: boolean;
  /** Covers the whole panel, whatever its body is scrolled to. */
  cover?: React.ReactNode;
}

const subscribeToHydration = () => () => undefined;

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  className,
  initialFocusRef,
  closeDisabled = false,
  cover,
}: ModalProps) {
  const titleId = React.useId();
  const close = React.useCallback(() => {
    if (!closeDisabled) onClose();
  }, [closeDisabled, onClose]);
  const dialogRef = useDialogA11y(isOpen, close, initialFocusRef);
  const { present, closing, opening, layerRef, scrimRef, layerProps, dragProps } = useOverlayMotion({ isOpen, close, closeDisabled, panelRef: dialogRef });
  const mounted = React.useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  if (!mounted || !present) return null;

  return createPortal(
    <div
      {...layerProps}
      ref={layerRef}
      className="fixed inset-0 z-[100] flex h-[100dvh] max-h-[100dvh] items-end justify-center overflow-hidden sm:items-center sm:p-4"
      style={{
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      data-testid="modal-backdrop"
    >
      {/* Its own element, so it can fade without taking the panel with it. The blur
          waits for `sm`: redrawing it behind a moving sheet drops frames on a phone. */}
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="motion-fade-in pointer-events-none fixed inset-0 bg-[var(--overlay)] sm:backdrop-blur-sm"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          // Sheet from the bottom edge on a handset (the backdrop is `items-end`
          // there), a settling dialog from `sm` — the motion follows the layout.
          'motion-sheet-in motion-sheet-in--dialog sheet-skirt relative flex max-h-[100dvh] w-full min-w-0 max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] outline-none sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl',
          className,
        )}
      >
        <Frozen key={opening} when={closing}>
          <div
            {...dragProps}
            className="sheet-handle relative flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2 sm:px-6"
          >
            <SheetGrip />
            <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold text-[var(--text)] [overflow-wrap:anywhere]">{title}</h2>
            <button
              type="button"
              onClick={close}
              disabled={closeDisabled}
              aria-label="ปิดหน้าต่าง"
              className="flex min-h-11 min-w-11 flex-none items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X aria-hidden="true" size={20} />
            </button>
          </div>
          <div
            className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain break-words p-4 [overflow-wrap:anywhere] sm:p-6"
            data-testid="modal-body"
            data-overlay-body
          >
            {children}
          </div>
          {footer && (
            <div
              className="sticky bottom-0 z-10 box-border shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-4"
              data-testid="modal-footer"
            >
              {footer}
            </div>
          )}
          {cover}
        </Frozen>
      </div>
    </div>,
    document.body,
  );
}
