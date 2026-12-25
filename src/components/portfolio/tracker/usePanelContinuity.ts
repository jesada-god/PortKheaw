'use client';

import { useCallback, useEffect, useRef } from 'react';
import { animate } from 'motion/mini';
import { useReducedMotion } from '@/src/hooks/useReducedMotion';

const TRAVEL = { duration: 0.32, ease: [0.16, 1, 0.3, 1] as const };
const CROSS_FADE = { duration: 0.2, ease: 'easeOut' as const };

/**
 * Carries one panel across a change of screen: the portfolio card that was tapped
 * becomes the card at the top of that portfolio, and goes back into its place.
 *
 * The two are different sizes and hold different figures, so neither is ever scaled:
 * a stretched number is unreadable, and on a wide screen the card is half the width.
 * They travel together from the one place to the other while the first fades into
 * the second. What travels first is a copy, because the original has already left the
 * page; it is inert, lasts a third of a second and shows exactly what was on screen,
 * hidden balances included.
 */
export function usePanelContinuity() {
  const reducedMotion = useReducedMotion();
  const rootRef = useRef<HTMLElement>(null);
  const departed = useRef<{ copy: HTMLElement; from: DOMRect } | null>(null);
  const cleanUp = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanUp.current?.(), []);

  /** Call before the screen changes, with the panel that is about to go. */
  const depart = useCallback((selector: string) => {
    departed.current = null;
    const panel = rootRef.current?.querySelector<HTMLElement>(selector);
    if (reducedMotion || !panel || typeof panel.animate !== 'function') return;
    const copy = panel.cloneNode(true) as HTMLElement;
    for (const element of [copy, ...copy.querySelectorAll('[id],[data-testid]')]) {
      element.removeAttribute('id');
      element.removeAttribute('data-testid');
    }
    departed.current = { copy, from: panel.getBoundingClientRect() };
  }, [reducedMotion]);

  /** Call once the new screen is in place and scrolled. Does nothing without a `depart`. */
  const arrive = useCallback((selector: string) => {
    const move = departed.current;
    departed.current = null;
    cleanUp.current?.();
    const root = rootRef.current;
    const panel = root?.querySelector<HTMLElement>(selector);
    if (!move || !root || !panel) return;
    const to = panel.getBoundingClientRect();
    // Scrolled out of sight: there is no place on screen to travel to.
    if (to.bottom <= 0 || to.top >= window.innerHeight) return;

    const { copy, from } = move;
    const x = from.left - to.left;
    const y = from.top - to.top;
    copy.setAttribute('inert', '');
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`,
      margin: '0', zIndex: '30', pointerEvents: 'none', transform: 'none', opacity: '1',
    });
    document.body.append(copy);
    // Over the sections that follow it, which it crosses on its way.
    Object.assign(panel.style, { position: 'relative', zIndex: '1' });
    const others = [...root.children].filter((child): child is HTMLElement => child instanceof HTMLElement && !child.contains(panel));

    animate(copy, { transform: ['translate3d(0, 0, 0)', `translate3d(${-x}px, ${-y}px, 0)`] }, TRAVEL);
    animate(copy, { opacity: [1, 0] }, CROSS_FADE);
    animate(panel, { transform: [`translate3d(${x}px, ${y}px, 0)`, 'none'] }, TRAVEL);
    animate(panel, { opacity: [0, 1] }, CROSS_FADE);
    for (const other of others) animate(other, { opacity: [0, 1] }, CROSS_FADE);

    const finish = () => {
      cleanUp.current = null;
      window.clearTimeout(timer);
      copy.remove();
      for (const element of [panel, ...others]) {
        element.getAnimations?.().forEach((running) => running.cancel());
        for (const property of ['transform', 'opacity', 'position', 'z-index']) element.style.removeProperty(property);
      }
    };
    const timer = window.setTimeout(finish, TRAVEL.duration * 1000 + 40);
    cleanUp.current = finish;
  }, []);

  return { rootRef, depart, arrive };
}
