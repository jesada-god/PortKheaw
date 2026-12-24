'use client';

import { useEffect, useState } from 'react';

/** Movement in one direction before it counts: a resting thumb trembles. */
export const SCROLL_SLOP_PX = 12;
/** Within this distance of either end of the page the dock always shows. */
export const EDGE_PX = 48;

/**
 * True while the reader is scrolling down through a page. Scrolling up, reaching
 * either end, or arriving on a new page brings it back to false.
 */
export function useHideOnScroll(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let turn = window.scrollY;
    let last = turn;
    const onScroll = () => {
      const y = window.scrollY;
      if (y === last) return;
      // The point the current direction started from.
      if ((y > last) !== (last > turn)) turn = last;
      last = y;
      const end = document.documentElement.scrollHeight - window.innerHeight;
      if (y <= EDGE_PX || y >= end - EDGE_PX) { turn = y; setHidden(false); return; }
      if (Math.abs(y - turn) >= SCROLL_SLOP_PX) setHidden(y > turn);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return hidden;
}
