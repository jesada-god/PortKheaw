import { animate } from 'motion/mini';
import { spring } from 'motion';

/**
 * How a dialog leaves, follows a finger and settles, kept out of React.
 *
 * Arriving stays in CSS (`motion-sheet-in`): nothing interrupts it. Everything here
 * starts from wherever the panel is at that moment, so a sheet caught half-way
 * never jumps. `motion/mini` hands each move to the browser's own animator, which
 * keeps it off the main thread; only the drag itself is written per event.
 */

/** Leaving is quicker than arriving (280ms / 200ms in foundation.css). */
export const SHEET_EXIT_MS = 200;
export const DIALOG_EXIT_MS = 130;
const MIN_FLING_MS = 110;

const EASE_EXIT = [0.4, 0, 1, 1] as const;
const EASE_FLING = [0.2, 0.6, 0.35, 1] as const;
const SETTLE = { type: spring, stiffness: 420, damping: 36 };

/** The furthest a sheet can be pulled above its place. `.sheet-skirt` covers 24px. */
const MAX_LIFT = 16;

export const canAnimate = (element: Element | null): element is HTMLElement =>
  element !== null && typeof element.animate === 'function';

/** The width at which a dialog stops being a sheet. Tailwind's `sm`. */
export const isSheetViewport = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639.98px)').matches;

const translateY = (y: number) => `translate3d(0, ${y}px, 0)`;

export function currentY(element: HTMLElement): number {
  const { transform } = getComputedStyle(element);
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0;
  return new DOMMatrixReadOnly(transform).m42;
}

/** Pulling past the resting place meets a resistance that grows with the pull. */
export const withResistance = (y: number) => (y >= 0 ? y : -MAX_LIFT * (1 - 1 / (1 - y / 60)));

/** Freezes whatever is running where it is, and hands the panel to the finger. */
export function grab(panel: HTMLElement, scrim: HTMLElement | null): number {
  const y = currentY(panel);
  const dim = scrim ? getComputedStyle(scrim).opacity : '1';
  for (const element of [panel, scrim]) element?.getAnimations?.().forEach((running) => running.cancel());
  place(panel, scrim, y);
  if (scrim) scrim.style.opacity = dim;
  return y;
}

export function place(panel: HTMLElement, scrim: HTMLElement | null, y: number) {
  panel.style.transform = translateY(y);
  if (scrim) scrim.style.opacity = String(1 - Math.min(1, Math.max(0, y / (panel.offsetHeight || 1))));
}

/** Back to its place, carrying the speed it was released with (px per second). */
export function settle(panel: HTMLElement, scrim: HTMLElement | null, velocity: number, instant: boolean) {
  const from = currentY(panel);
  if (instant || !canAnimate(panel)) {
    panel.style.transform = '';
    panel.style.opacity = '';
    if (scrim) scrim.style.opacity = '';
    return;
  }
  // The spring runs from 0 to 100, so its speed is a share of the way left to go.
  const share = Math.abs(from) < 1 ? 0 : Math.max(-2000, Math.min(2000, (-velocity / from) * 100));
  animate(panel, { transform: [getComputedStyle(panel).transform, 'none'] }, { ...SETTLE, velocity: share });
  animate(panel, { opacity: 1 }, { duration: 0.12 });
  if (scrim) animate(scrim, { opacity: 1 }, { duration: 0.2 });
}

/**
 * Sends the panel away and answers how long that takes. A sheet travels to the
 * bottom edge, no slower than the finger that threw it; a dialog fades in place.
 */
export function leave(panel: HTMLElement, scrim: HTMLElement | null, velocity = 0): number {
  if (!isSheetViewport()) {
    const options = { duration: DIALOG_EXIT_MS / 1000, ease: EASE_EXIT };
    animate(panel, { opacity: 0, transform: 'scale(0.97)' }, options);
    if (scrim) animate(scrim, { opacity: 0 }, options);
    return DIALOG_EXIT_MS;
  }
  const from = currentY(panel);
  const to = Math.max(from, window.innerHeight - (panel.getBoundingClientRect().top - from));
  const thrown = velocity > 0 ? ((to - from) / velocity) * 1000 : SHEET_EXIT_MS;
  const ms = Math.round(Math.min(SHEET_EXIT_MS, Math.max(MIN_FLING_MS, thrown)));
  const options = { duration: ms / 1000, ease: velocity > 0 ? EASE_FLING : EASE_EXIT };
  animate(panel, { transform: [translateY(from), translateY(to)] }, options);
  if (scrim) animate(scrim, { opacity: 0 }, options);
  return ms;
}

/**
 * For a dialog its caller stopped rendering outright, rather than closing: the
 * element React has just let go of is put back for as long as it takes to leave.
 */
export function leaveDetached(layer: HTMLElement, panel: HTMLElement, scrim: HTMLElement | null, scrollTop: number) {
  layer.setAttribute('inert', '');
  layer.setAttribute('aria-hidden', 'true');
  for (const element of [layer, ...layer.querySelectorAll('[id],[role="dialog"],[data-testid]')]) {
    for (const name of ['id', 'role', 'data-testid']) element.removeAttribute(name);
  }
  panel.classList.remove('motion-sheet-in', 'motion-sheet-in--dialog');
  scrim?.classList.remove('motion-fade-in');
  document.body.append(layer);
  const body = panel.querySelector('[data-overlay-body]');
  if (body) body.scrollTop = scrollTop;
  window.setTimeout(() => layer.remove(), leave(panel, scrim) + 20);
}
