'use client';

/*
 * Small pieces every overview section draws with: the section heading, its
 * refresh control, the Info disclosure and the number formatters. Shared by the
 * Home page and the market-insights panel on /tools, so the two read as one
 * product.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Info, RefreshCw } from 'lucide-react';
import { useBackLayer } from '@/src/hooks/useBackLayer';
import { moveOf } from '@/src/lib/presentation/move';
import { roundsToZero } from '@/src/utils/format';
import type { RetriableOverviewSection } from '@/src/lib/overview/client-state';

export function formatNumber(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return 'ยังไม่มีข้อมูล';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function signed(value: number | null, suffix = ''): string {
  if (value === null || !Number.isFinite(value)) return 'ยังไม่มีข้อมูล';
  // "-0.00%" and "+0.00%" name a direction the number does not show.
  if (roundsToZero(value)) return `${formatNumber(0)}${suffix}`;
  return `${value > 0 ? '+' : ''}${formatNumber(value)}${suffix}`;
}

export function tone(value: number | null): string {
  if (value === null || value === 0) return 'text-[var(--text-muted)]';
  return value > 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]';
}

/** A signed percentage's colour, gray when it barely moved. */
export function percentTone(percent: number | null): string {
  const move = moveOf(percent);
  if (move === 'up') return 'text-[var(--positive)]';
  if (move === 'down') return 'text-[var(--negative)]';
  return 'text-[var(--flat)]';
}

/**
 * The fill and the text colour for a signed percentage drawn as a pill.
 *
 * Three states, not two. Zero and unreadable both take the neutral surface,
 * for the reason `tone` takes the muted text for them: a green wash on
 * "0.00%" states a direction the number does not have, and one on "ยังไม่มี
 * ข้อมูล" states a direction nothing measured.
 *
 * `--positive-soft` and `--negative-soft` are `foundation.css`'s own 12%
 * washes of the two colours the text already uses, so the pill needs no
 * light/dark rule of its own — the wash follows whatever the appearance set
 * `--positive` and `--negative` to.
 */
export function changePill(value: number | null): string {
  const move = moveOf(value);
  if (move === 'flat' || move === 'unknown') {
    return 'bg-[var(--surface-hover)] text-[var(--text-muted)]';
  }
  return move === 'up'
    ? 'bg-[var(--positive-soft)] text-[var(--positive)]'
    : 'bg-[var(--negative-soft)] text-[var(--negative)]';
}

/** "See all" — a quiet text link; the brand colour is kept for primary actions. */
export function SeeAllLink({ href, testId }: { href: string; testId?: string }) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="flex min-h-11 items-center rounded-[var(--radius-control)] px-2 text-[length:var(--text-caption)] font-semibold text-[var(--text-secondary)] hover:text-[var(--text)]"
    >
      ดูทั้งหมด
    </Link>
  );
}

export function SectionTitle({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="home-section-head">
      <h2 className="home-title min-w-0">{title}</h2>
      {action && <span className="flex shrink-0 items-center gap-1">{action}</span>}
    </div>
  );
}

export function RetryButton({
  section,
  loading,
  onRetry,
}: {
  section: RetriableOverviewSection;
  loading: boolean;
  onRetry: (section: RetriableOverviewSection) => void;
}) {
  return (
    <button
      type="button"
      disabled={loading}
      aria-label="โหลดข้อมูลส่วนนี้ใหม่"
      onClick={() => onRetry(section)}
      className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
    >
      <RefreshCw
        size={17}
        aria-hidden="true"
        className={loading ? 'animate-spin motion-reduce:animate-none' : ''}
      />
    </button>
  );
}

/** Breathing room kept between an open Info panel and the edge of the screen. */
const PANEL_VIEWPORT_MARGIN = 8;

/**
 * The single Info affordance the overview sections share.
 *
 * It replaces two different things that both failed the same way on a phone: a
 * `title` attribute on a decorative icon (nothing happens on tap — a native
 * tooltip is hover-only), and a panel that lived in the DOM permanently with
 * `group-hover`/`group-focus-within` deciding its visibility (once a tap focused
 * the trigger, the panel stayed up with no way to dismiss it).
 *
 * The behaviour contract, identical wherever this is used:
 *  - closed on mount, and re-renders or a section refresh never open it;
 *  - a real `<button>` toggles it, so one tap opens and the next closes;
 *  - a pointer press outside the wrapper closes it, as does Escape, which then
 *    hands focus back to the trigger;
 *  - each instance owns its own state, so opening one leaves the other closed.
 *
 * Escape is claimed in the CAPTURE phase and stopped there for the same reason
 * as {@link InfoHint}: an enclosing disclosure must not be torn down along with
 * the explanation the reader opened.
 *
 * Presentation stays with the call site — `iconSize` and `triggerClassName` keep
 * each header looking exactly as it did — while the panel is deliberately shared
 * so the two sections read as one pattern.
 */
export function SectionInfo({
  label,
  testId,
  iconSize,
  triggerClassName,
  children,
}: {
  /** Thai `aria-label` for the trigger, e.g. `ข้อมูลอุตสาหกรรมเด่นวันนี้`. */
  label: string;
  testId: string;
  iconSize: number;
  triggerClassName: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  useBackLayer(open, () => setOpen(false));
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLSpanElement>(null);
  const panelId = useId();

  /*
   * Where the panel may sit is decided by flex-wrap, not by the markup. The
   * breadth Info rides at the end of a wrapping badge row, so on a phone it
   * lands near the left edge, where a right-anchored 288px panel hangs ~200px
   * off the screen — and the anchor that would be correct at 390px is the wrong
   * one at 430px, where the row no longer wraps. So the panel is measured once
   * it is open and nudged back inside the viewport. When it already fits — every
   * desktop case, and the industry header at any width — the shift is 0 and
   * nothing moves, which is why the layout is unchanged everywhere it was fine.
   */
  useLayoutEffect(() => {
    if (!open) return;
    const node = panelRef.current;
    if (!node) return;
    const clamp = () => {
      /*
       * The correction is read off the UNSHIFTED box: the transform is dropped
       * for the measurement and restored immediately, within the same layout
       * effect, so nothing is painted in between. Measuring the shifted box and
       * subtracting instead would make the result depend on its own output, and
       * anywhere `getBoundingClientRect` does not reflect the transform the two
       * would chase each other forever.
       */
      const previous = node.style.transform;
      node.style.transform = 'none';
      const rect = node.getBoundingClientRect();
      node.style.transform = previous;

      const viewport = document.documentElement.clientWidth;
      // No layout to measure (jsdom, or a hidden ancestor): leave it anchored.
      if (!viewport || !rect.width) return;

      const limit = viewport - PANEL_VIEWPORT_MARGIN;
      const next = rect.left < PANEL_VIEWPORT_MARGIN ? PANEL_VIEWPORT_MARGIN - rect.left
        : rect.right > limit ? limit - rect.right
          : 0;
      setShift((current) => (Math.abs(current - next) < 0.5 ? current : next));
    };
    clamp();
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    /*
     * The trigger sits inside the wrapper, so its own press is never treated as
     * "outside" — the click that follows does the toggling, and the panel cannot
     * be closed and reopened by the same gesture.
     */
    const onPointerDown = (event: Event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-describedby={open ? panelId : undefined}
        data-testid={`${testId}-trigger`}
        onClick={() => setOpen((value) => !value)}
        className={triggerClassName}
      >
        <Info size={iconSize} aria-hidden="true" />
      </button>
      {open && (
        <span
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={label}
          data-testid={`${testId}-panel`}
          style={shift ? { transform: `translateX(${shift}px)` } : undefined}
          className="absolute right-0 top-full z-20 block w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs leading-5 text-[var(--text-secondary)] shadow-xl"
        >
          {children}
        </span>
      )}
    </span>
  );
}

