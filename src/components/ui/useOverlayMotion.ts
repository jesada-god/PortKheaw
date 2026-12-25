'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject, type SyntheticEvent } from 'react';
import { useReducedMotion } from '@/src/hooks/useReducedMotion';
import { canAnimate, grab, isSheetViewport, leave, leaveDetached, place, settle, withResistance } from './overlay-motion';

/** Dragged past this share of its height, a sheet closes when let go. */
const CLOSE_SHARE = 0.25;
/** Thrown down at least this fast (px per second), it closes from anywhere. */
const FLING = 450;
/** A press has to move this far before it is a drag. */
const SLOP_PX = 4;
/** Speed is read over the last moments of the drag, not over all of it. */
const VELOCITY_WINDOW_MS = 90;
/** A finger that rested this long before lifting was putting the sheet down, not throwing it. */
const REST_MS = 100;
/** Anything less is a browser toolbar, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

type Phase = 'closed' | 'open' | 'closing';

/**
 * Presence, drag-to-close and keyboard room for `Modal` and `ResponsiveDialog`.
 *
 * `isOpen` stays the only truth. The moment it turns false the dialog is over for
 * everybody but the eye: focus, scroll and Back are handed back at once by
 * `useDialogA11y`, and what is still on screen is inert.
 */
export function useOverlayMotion({ isOpen, close, closeDisabled, panelRef }: {
  isOpen: boolean;
  close: () => void;
  closeDisabled: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
}) {
  const reducedMotion = useReducedMotion();
  const layerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const [{ phase, opening }, setState] = useState<{ phase: Phase; opening: number }>({ phase: 'closed', opening: 0 });
  // Derived while rendering, so no frame is painted with the wrong contents.
  if (isOpen && phase !== 'open') setState({ phase: 'open', opening: opening + 1 });
  if (!isOpen && phase === 'open') setState({ phase: 'closing', opening });

  const latest = useRef({ isOpen, close, closeDisabled, reducedMotion });
  useLayoutEffect(() => { latest.current = { isOpen, close, closeDisabled, reducedMotion }; });
  const velocity = useRef(0);
  const endDrag = useRef<(() => void) | null>(null);
  const wasClosing = useRef(false);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (phase === 'open') {
      if (wasClosing.current && panel) settle(panel, scrimRef.current, 0, latest.current.reducedMotion);
      wasClosing.current = false;
      return;
    }
    if (phase !== 'closing') return;
    endDrag.current?.();
    wasClosing.current = true;
    const gone = () => {
      wasClosing.current = false;
      setState((now) => (now.phase === 'closing' ? { ...now, phase: 'closed' } : now));
    };
    const thrown = velocity.current;
    velocity.current = 0;
    if (latest.current.reducedMotion || !canAnimate(panel)) { gone(); return; }
    // A timer, not the animation's own end: that never comes in a hidden tab.
    const timer = window.setTimeout(gone, leave(panel, scrimRef.current, thrown));
    return () => window.clearTimeout(timer);
  }, [phase, panelRef]);

  // A caller that unmounts an open dialog gets the same way out.
  useLayoutEffect(() => {
    if (phase !== 'open') return;
    const layer = layerRef.current;
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    return () => {
      if (!latest.current.isOpen || latest.current.reducedMotion || !layer || !canAnimate(panel)) return;
      const scrollTop = panel.querySelector('[data-overlay-body]')?.scrollTop ?? 0;
      queueMicrotask(() => { if (!layer.isConnected && canAnimate(panel)) leaveDetached(layer, panel, scrim, scrollTop); });
    };
  }, [phase, panelRef]);

  useEffect(() => () => endDrag.current?.(), []);

  /*
   * An on-screen keyboard covers the page without resizing it, so a sheet standing
   * on the bottom edge would have its buttons underneath. While one is up, the
   * layer is exactly the part of the screen that can be seen.
   *
   * What is covered is judged against the backdrop, which fills the page whether or
   * not there is a keyboard. `innerHeight` alone will not do: on some phones it shrinks
   * together with the visible part, and the keyboard would look like nothing at all.
   */
  useEffect(() => {
    const viewport = window.visualViewport;
    const layer = layerRef.current;
    if (phase !== 'open' || !viewport || !layer) return;
    let raised = false;
    const fit = () => {
      const covered = Math.max(window.innerHeight, scrimRef.current?.offsetHeight ?? 0) - viewport.height;
      const up = viewport.scale < 1.05 && covered > KEYBOARD_MIN_PX;
      if (!up && !raised) return;
      layer.style.top = up ? `${viewport.offsetTop}px` : '';
      layer.style.bottom = up ? 'auto' : '';
      layer.style.height = up ? `${viewport.height}px` : '';
      if (panelRef.current) panelRef.current.style.maxHeight = up ? '100%' : '';
      const field = document.activeElement;
      if (up && !raised && field && panelRef.current?.contains(field)) field.scrollIntoView?.({ block: 'center' });
      raised = up;
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    window.addEventListener('resize', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [phase, panelRef]);

  /** Goes on the title bar only: the body has its own scrolling to do. */
  const onPointerDown = (event: ReactPointerEvent) => {
    const panel = panelRef.current;
    if (!panel || !latest.current.isOpen || latest.current.closeDisabled || !isSheetViewport()) return;
    if (event.button > 0 || !event.isPrimary) return;
    if ((event.target as Element).closest('button, a, input, select, textarea')) return;
    endDrag.current?.();

    const { pointerId, clientY: startY } = event;
    const scrim = scrimRef.current;
    const base = grab(panel, scrim);
    let y = base;
    let dragging = Math.abs(base) > 1;
    let trail = [{ at: event.timeStamp, y: startY }];

    const detach = () => {
      endDrag.current = null;
      for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.removeEventListener(type, track);
    };
    const track = (moved: PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      if (moved.type !== 'pointercancel') {
        dragging ||= Math.abs(moved.clientY - startY) > SLOP_PX;
        if (dragging) {
          y = withResistance(base + moved.clientY - startY);
          place(panel, scrim, y);
        }
        if (moved.type === 'pointermove') {
          // The point before this one always counts, however far apart a busy phone sends them.
          trail = [...trail.filter((point, index) => index === trail.length - 1 || moved.timeStamp - point.at < VELOCITY_WINDOW_MS), { at: moved.timeStamp, y: moved.clientY }];
          return;
        }
      }
      detach();
      // Read up to the last movement. Lifting off comes a little later, and counting
      // that wait would make every throw look slower than it was.
      const first = trail[0];
      const last = trail[trail.length - 1];
      const rested = moved.timeStamp - last.at > REST_MS;
      const speed = !rested && last.at > first.at ? ((last.y - first.y) / (last.at - first.at)) * 1000 : 0;
      const far = y > panel.offsetHeight * CLOSE_SHARE && speed > -FLING / 2;
      const thrown = y > SLOP_PX && speed > FLING;
      const { reducedMotion: instant, closeDisabled: held } = latest.current;
      if (moved.type === 'pointerup' && dragging && !held && (far || thrown)) {
        velocity.current = Math.max(0, speed);
        latest.current.close();
        // The caller may refuse, because it is saving. The sheet then comes back.
        window.requestAnimationFrame(() => {
          if (!latest.current.isOpen || !panel.isConnected) return;
          velocity.current = 0;
          settle(panel, scrim, 0, latest.current.reducedMotion);
        });
        return;
      }
      settle(panel, scrim, speed, instant);
    };
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, track);
    endDrag.current = detach;
  };

  const closing = phase === 'closing';
  const block = (event: SyntheticEvent) => { event.preventDefault(); event.stopPropagation(); };
  return {
    present: phase !== 'closed',
    closing,
    /** A new value per opening: reopening mid-exit must not inherit half-filled fields. */
    opening,
    layerRef,
    scrimRef,
    /** `inert` covers real input. The handlers cover anything already on its way. */
    layerProps: closing
      ? { inert: true, onClickCapture: block, onSubmitCapture: block, onKeyDownCapture: block }
      : {},
    dragProps: { onPointerDown },
  };
}
