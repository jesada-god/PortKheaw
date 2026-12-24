'use client';

import Image, { type ImageProps } from 'next/image';
import { useEffect, useRef } from 'react';
import { APPEARANCE_CHANGE_EVENT } from '@/src/themes/ThemeProvider';
import { motionReduced } from '@/src/themes/theme-transition';
import { normalizeTheme, type ThemeId } from '@/src/themes/types';
import { cn } from '@/src/utils/cn';
import { BRAND_ART, dyedArtUrl, type BrandArt } from './brand-art';

export const KHEAW_FLOW_MS = 600;

/**
 * Kheaw in the reader's theme: the logo, the loader and the empty states. Never
 * the portfolio mood, whose colours mean something.
 *
 * At rest this is plain markup and CSS (themes/brand-art.css), which is what
 * makes the first paint right without JavaScript. This component only plays the
 * change: it loads the new artwork completely, then lets it flow up from the
 * base over the old one.
 *
 * The change is written to the DOM rather than kept in React state because the
 * old artwork has to be pinned in the same tick the theme attribute moves. A
 * render later is one frame of the new Kheaw before its own animation.
 */
export function ThemeKheaw({
  art,
  className,
  ...image
}: { art: BrandArt; className?: string } & Omit<ImageProps, 'src' | 'alt' | 'className'>) {
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let shown = normalizeTheme(document.documentElement.dataset.theme);
    let wanted = shown;
    let busy = false;
    let disposed = false;
    let layer: HTMLImageElement | null = null;
    element.dataset.shown = shown;

    const load = async (theme: ThemeId): Promise<HTMLImageElement> => {
      const original = element.querySelector('img');
      const next = document.createElement('img');
      next.alt = '';
      next.setAttribute('aria-hidden', 'true');
      next.draggable = false;
      next.className = 'theme-kheaw__layer';
      next.src = theme === 'portkheaw'
        ? original?.currentSrc || original?.src || BRAND_ART[art]
        : dyedArtUrl(art, theme);
      await next.decode?.();
      return next;
    };

    // One change at a time, always toward the newest request: a burst of
    // presses finishes the flow in progress and then goes straight to the last.
    const run = async () => {
      if (busy) return;
      busy = true;
      while (!disposed && shown !== wanted) {
        const target = wanted;
        const next = await load(target).catch(() => null);
        if (disposed) break;
        if (target !== wanted) continue;
        if (next && typeof next.animate === 'function' && !motionReduced()) {
          layer = next;
          element.append(next);
          await next.animate(
            [{ clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
            { duration: KHEAW_FLOW_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
          ).finished.catch(() => undefined);
        }
        if (disposed) break;
        shown = target;
        element.dataset.shown = target;
        // Two frames, so the artwork underneath has painted before its cover goes.
        if (layer) {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          layer.remove();
          layer = null;
        }
      }
      busy = false;
    };

    const onChange = () => {
      wanted = normalizeTheme(document.documentElement.dataset.theme);
      void run();
    };
    window.addEventListener(APPEARANCE_CHANGE_EVENT, onChange);
    return () => {
      disposed = true;
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, onChange);
      layer?.remove();
    };
  }, [art]);

  return (
    <span ref={host} data-art={art} aria-hidden="true" className={cn('theme-kheaw', className)}>
      <Image {...image} src={BRAND_ART[art]} alt="" aria-hidden="true" className="theme-kheaw__original" />
      <span className="theme-kheaw__dyed" />
    </span>
  );
}
