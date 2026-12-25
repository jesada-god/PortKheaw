'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isAuthShellPath } from '@/src/lib/auth/paths';
import { MAINTENANCE_PATH } from '@/src/lib/maintenance/maintenance-gate';
import { attachBubbles, BUBBLES_STORAGE_KEY, clearStockBubbles, leaveStock, recentStocksChanged } from './current-stock';
import { startBubblePriceFeed, type BubblePriceFeed } from './price-feed';

/** The page header, notch included, and a little air under it. */
const HEADER_SPACE = 'calc(max(4rem, 3.25rem + env(safe-area-inset-top)) + 8px)';
/** The dock's whole footprint: bar, home indicator and a 20px gap. */
const DOCK_SPACE = 'var(--dock-clearance)';

function cssLength(value: string): number {
  const probe = document.createElement('div');
  probe.style.cssText = `position:fixed;visibility:hidden;height:${value}`;
  document.body.append(probe);
  const height = probe.offsetHeight;
  probe.remove();
  return height;
}

/** The symbol of a stock page's address, or null anywhere else. */
export function stockOfPath(pathname: string): string | null {
  const segment = /^\/stock\/([^/]+)/.exec(pathname)?.[1];
  if (!segment) return null;
  try { return decodeURIComponent(segment).toUpperCase(); } catch { return null; }
}

/** Recently viewed stocks, floating over every page. Mounted once, in the root layout. */
export function StockBubblesRuntime({ authenticated }: { authenticated: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  // The sign-in and maintenance screens show nothing but themselves.
  const shown = !isAuthShellPath(pathname) && pathname !== MAINTENANCE_PATH;
  const latest = useRef({ pathname, router });
  useEffect(() => { latest.current = { pathname, router }; }, [pathname, router]);

  useEffect(() => {
    if (!shown) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import('./stock-bubbles.js').then(() => {
      if (cancelled || !window.StockBubbles) return;
      let feed: BubblePriceFeed | null = null;
      const bubbles = window.StockBubbles.create({
        storageKey: BUBBLES_STORAGE_KEY,
        viewing: stockOfPath(latest.current.pathname),
        top: cssLength(HEADER_SPACE),
        bottom: cssLength(DOCK_SPACE),
        onOpen: ({ symbol }) => latest.current.router.push(`/stock/${encodeURIComponent(symbol)}`),
        onChange: (symbols) => { feed?.sync(symbols); recentStocksChanged(); },
      });
      const detach = attachBubbles(bubbles);
      feed = startBubblePriceFeed(bubbles);
      stop = () => { detach(); feed?.stop(); bubbles.destroy(); };
    }).catch(() => { /* The page works without them. */ });
    return () => { cancelled = true; stop?.(); };
  }, [shown]);

  /*
   * The stock page reports its own departure. This covers the one that never
   * got as far as mounting: refreshed, then left while still loading.
   */
  useEffect(() => { if (stockOfPath(pathname) === null) leaveStock(); }, [pathname]);

  const wasAuthenticated = useRef(authenticated);
  useEffect(() => {
    if (wasAuthenticated.current && !authenticated) clearStockBubbles();
    wasAuthenticated.current = authenticated;
  }, [authenticated]);

  return null;
}
