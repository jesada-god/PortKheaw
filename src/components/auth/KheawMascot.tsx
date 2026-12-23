import { KheawStage } from '@/src/components/brand/KheawStage';

/**
 * Kheaw, from the one committed brand asset. The mascot is never redrawn,
 * recoloured or filtered here — silhouette, arrow, eyes, cheeks and mouth come
 * straight from `public/brand/kheaw-mark.png`, which is also what the app
 * header and the installed icons use.
 *
 * It now stands on `KheawStage`: the same artwork, breathing on a contact
 * shadow and tilting toward a mouse in perspective. The stage reserves the
 * same square box the bare image did (plus its shadow), so the mascot still
 * sits in normal flow and cannot cover a field, an error or a submit button.
 */
export const KHEAW_MASCOT_SRC = '/brand/kheaw-mark.png';

const SIZES = {
  sm: 72,
  md: 112,
  lg: 168,
} as const;

export function KheawMascot({
  size = 'md',
  priority = false,
  className,
}: {
  size?: keyof typeof SIZES;
  priority?: boolean;
  className?: string;
}) {
  return (
    <KheawStage
      pose="mark"
      size={SIZES[size]}
      priority={priority}
      className={className}
    />
  );
}
