'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { dockNavItems, isNavItemActive } from '@/src/config/navigation';
import { returnToHome } from '@/src/lib/navigation/history';
import { useReducedMotion } from '@/src/hooks/useReducedMotion';
import { createDockMotion, type DockMotion } from './dock-motion';
import { useHideOnScroll } from './useHideOnScroll';

/** A press held this long, or moved this far, becomes a drag. */
export const HOLD_MS = 160;
export const SLOP_PX = 8;
/** Vertical distance from the press at which releasing cancels. */
export const CANCEL_PX = 80;
/** How long after a drag the browser's synthesised click is still ignored. */
const GHOST_CLICK_MS = 400;

/** A press being tracked. Lives in a ref: none of it belongs in a render. */
interface Press {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  dragging: boolean;
  /** The slot under the finger, or -1 while the drag is cancelled. */
  over: number;
  /** Clears the hold timer and the window listeners. */
  detach: () => void;
}

export default function FloatingDock({ authenticated, isAdmin }: {
  /**
   * Resolved on the server, in the root layout, and passed down. Discovering it
   * here would cost a round trip per page and hydrate against markup the server
   * rendered with a different number of destinations.
   */
  authenticated: boolean;
  /** The stored role, resolved in the same place. Adds the operator console's slot. */
  isAdmin: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const hidden = useHideOnScroll();
  // Everything below reads this list, never `primaryNavItems`: the render and
  // the drag have to agree on what each slot is.
  const navItems = dockNavItems({ authenticated, isAdmin, pathname });
  const activeIndex = navItems.findIndex((item) => isNavItemActive(pathname, item.href));
  // Only for the server's markup. Afterwards the motion owns the pill's style, so
  // this must not change or React would write over it.
  const [initialIndex] = useState(activeIndex);
  const [navigating, startNavigation] = useTransition();

  const listRef = useRef<HTMLUListElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const motion = useRef<DockMotion | null>(null);
  const press = useRef<Press | null>(null);
  const dragEndedAt = useRef(-Infinity);
  /** Where the pill rests when nobody is dragging it, and whether it may animate. */
  const rest = useRef({ index: activeIndex, instant: true });

  useLayoutEffect(() => {
    if (!listRef.current || !pillRef.current) return;
    const created = createDockMotion(listRef.current, pillRef.current);
    created.settle(rest.current.index, true);
    motion.current = created;
    return () => {
      press.current?.detach();
      press.current = null;
      created.destroy();
    };
  }, []);

  /*
   * The route is the truth. This runs on every arrival — a tap, Back, a redirect —
   * and also when a navigation ends where it began, which returns the pill from
   * the destination it had already moved to.
   */
  useEffect(() => {
    if (navigating) return;
    rest.current = { index: activeIndex, instant: reducedMotion };
    if (!press.current?.dragging) motion.current?.settle(activeIndex, reducedMotion);
  }, [activeIndex, navigating, reducedMotion]);

  const go = (index: number) => {
    motion.current?.settle(index, reducedMotion);
    const { href } = navItems[index];
    // Home is stepped back to, scroll and all, rather than opened a second time.
    if (!returnToHome(href)) startNavigation(() => router.push(href));
  };

  const follow = (current: Press) => {
    const box = listRef.current?.getBoundingClientRect();
    if (!box?.width) return;
    const { index: home, instant } = rest.current;
    const position = Math.min(navItems.length - 1, Math.max(0,
      ((current.x - box.left) / box.width) * navItems.length - 0.5));
    const over = Math.abs(current.y - current.y0) > CANCEL_PX ? -1 : Math.round(position);
    if (over < 0) motion.current?.settle(home, instant);
    else motion.current?.follow(position, instant);
    if (current.dragging && over >= 0 && over !== current.over) navigator.vibrate?.(8);
    current.dragging = true;
    current.over = over;
  };

  const onPointerDown = (event: React.PointerEvent) => {
    // Other buttons belong to the platform, and a second finger is not a new press.
    if (event.button > 0 || (press.current && press.current.id !== event.pointerId)) return;
    press.current?.detach();

    const { pointerId: id, clientX, clientY } = event;
    const current: Press = {
      id, x0: clientX, y0: clientY, x: clientX, y: clientY, dragging: false, over: -1,
      detach: () => {
        window.clearTimeout(timer);
        for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) {
          window.removeEventListener(type, track);
        }
      },
    };
    const timer = window.setTimeout(() => follow(current), HOLD_MS);
    /* On `window`, so a mouse that leaves the bar is still heard without capturing
       the pointer — capture would take the click away from the link. */
    const track = (moved: PointerEvent) => {
      if (moved.pointerId !== id) return;
      if (moved.type !== 'pointercancel') {
        current.x = moved.clientX;
        current.y = moved.clientY;
        if (current.dragging || Math.hypot(current.x - current.x0, current.y - current.y0) > SLOP_PX) {
          follow(current);
        }
        if (moved.type === 'pointermove') return;
      }
      current.detach();
      press.current = null;
      // Never became a drag: it was a tap, and the link's own click is on its way.
      if (!current.dragging) return;
      dragEndedAt.current = moved.timeStamp;
      if (moved.type === 'pointerup' && current.over >= 0) go(current.over);
      else motion.current?.settle(rest.current.index, rest.current.instant);
    };
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, track);
    }
    press.current = current;
  };

  const onClick = (event: React.MouseEvent, index: number) => {
    // `detail` is 0 for a keyboard activation, which never follows a drag.
    if (event.detail > 0 && event.timeStamp - dragEndedAt.current < GHOST_CLICK_MS) {
      event.preventDefault();
      return;
    }
    // "Open in a new tab" and its relatives stay the browser's.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(index);
  };

  return (
    <nav
      aria-label="เมนูหลัก"
      className="dock"
      data-hidden={hidden ? '' : undefined}
      onPointerDown={onPointerDown}
      // A held press is a drag here, not a request for the link's context menu.
      onContextMenu={(event) => { if (press.current) event.preventDefault(); }}
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="dock__pill"
        style={{
          width: `calc((100% - 16px) / ${navItems.length})`,
          transform: `translateX(${Math.max(0, initialIndex) * 100}%)`,
          opacity: initialIndex < 0 ? 0 : 1,
        }}
      />
      <ul ref={listRef} className="dock__list">
        {navItems.map((item, index) => {
          const Icon = item.icon;
          const active = index === activeIndex;
          return (
            <li key={item.href} className="dock__slot">
              <Link
                href={item.href}
                prefetch={item.prefetch}
                aria-label={item.name}
                title={item.name}
                aria-current={active ? 'page' : undefined}
                className="dock__item"
                // A native link drag would swallow every pointermove after it.
                draggable={false}
                onClick={(event) => onClick(event, index)}
              >
                <Icon aria-hidden="true" strokeWidth={active ? 2.4 : 2} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
