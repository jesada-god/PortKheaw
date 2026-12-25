'use client';

import Image from 'next/image';
import { useCallback, useRef, type CSSProperties, type PointerEvent } from 'react';
import { cn } from '@/src/utils/cn';

/**
 * Kheaw, standing on a stage: the brand's one dimensional moment.
 *
 * WHY NOT WEBGL. The mascot already exists as finished artwork — a glossy
 * jelly with its own painted light — and it appears flat in a dozen places
 * (loader, empty states, the portfolio goal card). A modelled 3D Kheaw would
 * be a second, different Kheaw beside those, which is the "mixed 3D styles"
 * the brief rules out, and it would cost three.js (~150 KB gzip) for one
 * decorative object. This gives the same artwork depth instead:
 *
 *   - it floats on a slow 6s breath, with a contact shadow that tightens and
 *     darkens as it sinks — the cue that makes an object read as standing
 *     on something rather than pasted on;
 *   - on a fine pointer it tilts toward the cursor in real perspective, and a
 *     specular sheen, masked to the jelly's own silhouette, slides across it
 *     the way light would across a curved surface;
 *   - a press squashes it like jelly, on a spring.
 *
 * Every frame is transform/opacity; the pointer writes two custom properties
 * per animation frame at most and never reads layout after the first enter,
 * so there is no thrashing. Reduced motion (the OS setting or the in-app one)
 * leaves a still, lit mascot: the float is capped by the global rules, and
 * the tilt handler checks the same signal before it writes anything.
 *
 * Decorative by contract: `aria-hidden`, no focus stop, no text. Whatever page
 * it sits on must make sense with it removed.
 */
const ARTWORK = {
  /** The brand mark: logo, app icon and the auth pages' Kheaw. */
  mark: '/brand/kheaw-mark.png',
  /** The in-app "nothing here yet" sticker, already used by EmptyState. */
  laptop: '/brand/10_empty_laptop.png',
} as const;

/*
 * The sheen's mask is the artwork's own alpha, fetched through the image
 * optimiser at 256px. Masking with the raw file would download the 1.1 MB
 * source PNG of the mark a second time, beside the optimised copy that is
 * actually displayed.
 */
function maskUrl(src: string): string {
  return `url(/_next/image?url=${encodeURIComponent(src)}&w=256&q=75)`;
}

export type KheawPose = keyof typeof ARTWORK;

/** The 3D motion a mood plays continuously, on every device (globals.css). */
export type KheawMood = 'up' | 'calm' | 'down';

export function motionReduced(): boolean {
  if (typeof window === 'undefined') return true;
  return document.documentElement.hasAttribute('data-reduce-motion')
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function KheawStage({
  pose = 'mark',
  src,
  mood,
  size = 112,
  interactive = true,
  priority = false,
  className,
}: {
  pose?: KheawPose;
  /** Any other Kheaw artwork in /public/brand (the portfolio mood stickers). Wins over `pose`. */
  src?: string;
  /** Continuous 3D mood motion. Omitted: Kheaw only breathes. */
  mood?: KheawMood;
  /** Rendered width and height of the artwork, in CSS pixels. */
  size?: number;
  /** Tilt and sheen follow the pointer. Off for small, incidental placements. */
  interactive?: boolean;
  priority?: boolean;
  className?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const rect = useRef<DOMRect | null>(null);

  const art = src ?? ARTWORK[pose];

  const write = useCallback((x: number, y: number) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      stage.current?.style.setProperty('--kheaw-px', x.toFixed(3));
      stage.current?.style.setProperty('--kheaw-py', y.toFixed(3));
    });
  }, []);

  const onEnter = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || motionReduced()) return;
    rect.current = event.currentTarget.getBoundingClientRect();
    stage.current?.setAttribute('data-tilting', '');
  }, []);

  const onMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const box = rect.current;
    if (!box || event.pointerType !== 'mouse') return;
    // -1…1 from the centre, clamped so a cursor far outside cannot over-rotate.
    const x = Math.max(-1, Math.min(1, ((event.clientX - box.left) / box.width) * 2 - 1));
    const y = Math.max(-1, Math.min(1, ((event.clientY - box.top) / box.height) * 2 - 1));
    write(x, y);
  }, [write]);

  const onLeave = useCallback(() => {
    rect.current = null;
    stage.current?.removeAttribute('data-tilting');
    write(0, 0);
  }, [write]);

  return (
    <div
      ref={stage}
      aria-hidden="true"
      data-kheaw-stage
      className={cn('kheaw-stage', className)}
      style={{ '--kheaw-size': `${size}px` } as CSSProperties}
      onPointerEnter={interactive ? onEnter : undefined}
      onPointerMove={interactive ? onMove : undefined}
      onPointerLeave={interactive ? onLeave : undefined}
    >
      <div className="kheaw-stage__float">
        <div className="kheaw-stage__body">
          <div className="kheaw-stage__mood" data-mood={mood}>
            <Image
              src={art}
              alt=""
              width={512}
              height={512}
              sizes={`${size}px`}
              priority={priority}
              draggable={false}
              className="kheaw-stage__art"
            />
            {interactive && (
              <span
                className="kheaw-stage__sheen"
                style={{ maskImage: maskUrl(art), WebkitMaskImage: maskUrl(art) }}
              />
            )}
          </div>
        </div>
      </div>
      <span className="kheaw-stage__shadow" />
    </div>
  );
}
