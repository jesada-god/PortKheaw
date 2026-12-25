'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { dockNavItems, isNavItemActive } from '@/src/config/navigation';
import { returnToHome } from '@/src/lib/navigation/history';
import { useDockGesture } from './useDockGesture';
import { useHideOnScroll } from './useHideOnScroll';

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
  const hidden = useHideOnScroll();
  // Everything below reads this list, never `primaryNavItems`: the render and
  // the drag have to agree on what each slot is.
  const navItems = dockNavItems({ authenticated, isAdmin, pathname });
  const activeIndex = navItems.findIndex((item) => isNavItemActive(pathname, item.href));
  const [navigating, startNavigation] = useTransition();

  const { listRef, bar, pill, onSlotClick } = useDockGesture({
    count: navItems.length,
    activeIndex,
    navigating,
    onPick: (index) => {
      const { href } = navItems[index];
      // Home is stepped back to, scroll and all, rather than opened a second time.
      if (!returnToHome(href)) startNavigation(() => router.push(href));
    },
  });

  return (
    <nav
      aria-label="เมนูหลัก"
      className="dock"
      data-hidden={hidden ? '' : undefined}
      {...bar}
    >
      <span {...pill} />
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
                onClick={(event) => onSlotClick(event, index)}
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
