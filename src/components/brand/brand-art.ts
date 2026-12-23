import type { ThemeId } from '@/src/themes/types';

/**
 * Kheaw's artwork outside the portfolio mood. PortKheaw wears the committed
 * originals; the other themes wear copies dyed by scripts/recolor-kheaw.py.
 * brand-art.css names the same dyed files for the first paint.
 */
export const BRAND_ART = {
  /** The logo. */
  mark: '/brand/kheaw-mark.png',
  /** The loading indicator. */
  loading: '/brand/kheaw-loading.webp',
  /** "Nothing here yet". The portfolio mood uses this file too, so it is only read. */
  laptop: '/brand/10_empty_laptop.png',
} as const;

export type BrandArt = keyof typeof BRAND_ART;

export function dyedArtUrl(art: BrandArt, theme: Exclude<ThemeId, 'portkheaw'>): string {
  return `/brand/themed/${art}-${theme}.webp`;
}
