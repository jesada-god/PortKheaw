'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { motionReduced } from '@/src/components/brand/KheawStage';

/**
 * The Kheaw that keeps the visitor company on the auth pages.
 *
 *   name / email   delighted: bounces, and its eyes follow what is being typed
 *   password       flustered, then hops round to face away
 *   show password  glances back over its shoulder
 *   sending        waits, hopping
 *   an error       a worried face
 *   a tap          giggles
 *
 * It only watches the shell around it (focus, `aria-busy`, `role="alert"`), the
 * same signals a screen reader gets, so no form has to know it exists and the
 * sign-in logic is untouched. It never reads a password's text or length.
 *
 * The body is the committed artwork with its face lifted off (see
 * scripts/build-kheaw-blank.py); without the face it is Kheaw's back.
 * Decorative by contract: `aria-hidden`, no focus stop.
 */
export type BuddyMood = 'idle' | 'watch' | 'fluster' | 'away' | 'peek' | 'wait' | 'oops' | 'giggle';

const LINES: Record<Exclude<BuddyMood, 'idle' | 'watch'>, string> = {
  fluster: 'อุ๊ย! เดี๋ยวหันหลังให้นะ',
  away: 'หันหลังให้แล้ว กรอกได้เลย',
  peek: 'ขอแอบดูนิดนึงน้า',
  wait: 'แป๊บนึงนะ กำลังไป!',
  oops: 'ไม่เป็นไรนะ ลองดูอีกที',
  giggle: 'ฮิฮิ จั๊กจี้!',
};

const FLUSTER_MS = 800;
const OOPS_MS = 3200;
const GIGGLE_MS = 1300;

/** What the shell's own state calls for, before any timed reaction. */
function readMood(shell: Element): BuddyMood {
  if (shell.querySelector('button[aria-busy="true"]')) return 'wait';
  const active = document.activeElement;
  if (active && shell.contains(active)) {
    const input = active instanceof HTMLInputElement
      ? active
      // The show/hide toggle belongs to the field it sits in.
      : active.matches('button[aria-pressed]') ? active.parentElement?.querySelector('input') : null;
    if (input) {
      if (!input.autocomplete.includes('password')) return 'watch';
      return input.type === 'password' ? 'away' : 'peek';
    }
  }
  return shell.querySelector('[role="alert"]') ? 'oops' : 'idle';
}

export function KheawBuddy({ greeting, delight = greeting }: {
  greeting: string;
  /** Said while the name or email is being filled in. */
  delight?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const hop = useRef<HTMLDivElement>(null);
  const giggle = useRef<() => void>(() => {});
  const [mood, setMood] = useState<BuddyMood>('idle');

  useEffect(() => {
    const buddy = root.current;
    const shell = buddy?.closest('[data-auth-shell]');
    if (!buddy || !shell) return;

    let current: BuddyMood = 'idle';
    let timer = 0;
    let frame = 0;

    const show = (next: BuddyMood) => {
      current = next;
      setMood(next);
    };
    /** Plays a short reaction, then returns to whatever the form calls for. */
    const react = (next: BuddyMood, ms: number) => {
      window.clearTimeout(timer);
      show(next);
      timer = window.setTimeout(() => { timer = 0; show(readMood(shell)); }, ms);
    };
    const update = () => {
      const next = readMood(shell);
      if (current === 'wait' && next !== 'wait' && shell.querySelector('[role="alert"]')) return react('oops', OOPS_MS);
      if (next === 'away' && !['away', 'peek', 'fluster'].includes(current)) return react('fluster', FLUSTER_MS);
      if (next === 'away' && current === 'fluster') return;
      window.clearTimeout(timer);
      timer = 0;
      show(next);
    };

    const look = (clientX: number, clientY: number) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = buddy.getBoundingClientRect();
        const dx = clientX - (box.left + box.width / 2);
        const dy = clientY - (box.top + box.height * 0.6);
        const far = Math.max(Math.hypot(dx, dy), 90);
        buddy.style.setProperty('--look-x', (dx / far).toFixed(2));
        buddy.style.setProperty('--look-y', (dy / far).toFixed(2));
      });
    };
    /** Toward roughly where the caret is. Passwords only get "the field". */
    const lookAtField = (input: HTMLInputElement) => {
      const box = input.getBoundingClientRect();
      const typed = input.autocomplete.includes('password') ? 0 : input.value.length * 8;
      look(Math.min(box.left + 46 + typed, box.right), box.top + box.height / 2);
    };

    const onFocusIn = (event: Event) => {
      if (event.target instanceof HTMLInputElement) lookAtField(event.target);
      update();
    };
    // `activeElement` is the body until focus lands; wait for it, so moving
    // between two fields does not flash the idle face.
    const onFocusOut = () => { window.setTimeout(() => { if (!timer) update(); }, 0); };
    const onInput = (event: Event) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      lookAtField(event.target);
      if (current === 'oops') update();
      if (current !== 'watch' || motionReduced()) return;
      hop.current?.animate?.(
        [{ transform: 'none' }, { transform: 'translate3d(0,-7%,0) scale(0.97,1.04)' }, { transform: 'scale(1.04,0.96)' }, { transform: 'none' }],
        { duration: 260, easing: 'ease-out' },
      );
    };
    const onPointer = (event: Event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === 'mouse' && (current === 'idle' || current === 'oops') && !motionReduced()) {
        look(pointer.clientX, pointer.clientY);
      }
    };

    giggle.current = () => { if (current !== 'wait') react('giggle', GIGGLE_MS); };
    const observer = new MutationObserver(() => {
      // A timed reaction finishes on its own, unless sending starts.
      if (!timer || readMood(shell) === 'wait') update();
    });
    observer.observe(shell, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy', 'type'] });
    shell.addEventListener('focusin', onFocusIn);
    shell.addEventListener('focusout', onFocusOut);
    shell.addEventListener('input', onInput);
    shell.addEventListener('pointermove', onPointer);
    update();

    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      shell.removeEventListener('focusin', onFocusIn);
      shell.removeEventListener('focusout', onFocusOut);
      shell.removeEventListener('input', onInput);
      shell.removeEventListener('pointermove', onPointer);
    };
  }, []);

  const line = mood === 'idle' ? greeting : mood === 'watch' ? delight : LINES[mood];

  return (
    <div ref={root} aria-hidden="true" data-mood-buddy={mood} className="auth-buddy">
      <p key={mood} className="auth-buddy__bubble">{line}</p>
      {/* preventDefault keeps focus (and a phone's keyboard) where it was. */}
      <div className="auth-buddy__figure" onPointerDown={(event) => { event.preventDefault(); giggle.current(); }}>
        <span className="auth-buddy__shadow" />
        <div ref={hop} className="auth-buddy__hop">
          <div className="auth-buddy__body">
            <Image src="/brand/kheaw-blank.webp" alt="" width={640} height={640} sizes="(min-width: 1024px) 340px, 150px" priority draggable={false} className="auth-buddy__art" />
            <svg viewBox="0 0 640 640" className="auth-buddy__face"><Face mood={mood} /></svg>
          </div>
        </div>
        {mood === 'watch' || mood === 'giggle' ? <Sparkles /> : null}
      </div>
    </div>
  );
}

const INK = '#0B0F0C';
const EYES = [193, 434] as const;

function Face({ mood }: { mood: BuddyMood }) {
  const line = { fill: 'none', stroke: INK, strokeWidth: 15, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  const worried = mood === 'fluster' || mood === 'oops';
  const smiling = mood === 'giggle' || mood === 'wait';

  return (
    <>
      <ellipse cx="141" cy="438" rx="32" ry="19" fill="#FF8FA6" />
      <ellipse cx="484" cy="438" rx="32" ry="19" fill="#FF8FA6" />
      {smiling
        ? EYES.map((x) => <path key={x} d={`M${x - 36} 392 Q${x} 334 ${x + 36} 392`} {...line} strokeWidth={17} />)
        : (
          <g className="auth-buddy__look">
            {EYES.map((x) => (
              <g key={x} className="auth-buddy__eye">
                <ellipse cx={x} cy="377" rx="43" ry="54" fill={INK} />
                <ellipse cx={x - 9} cy="351" rx="14" ry="17" fill="#FFF" transform={`rotate(25 ${x - 9} 351)`} />
                <circle cx={x + 20} cy="402" r="7" fill="#FFF" />
                {mood === 'watch' ? <circle cx={x - 14} cy="394" r="8" fill="#FFF" /> : null}
              </g>
            ))}
          </g>
        )}
      {worried ? (
        <>
          <path d="M150 304 L212 284 M477 304 L415 284" {...line} strokeWidth={12} />
          <path d="M268 446 q15 -20 30 0 t30 0 t30 0" {...line} />
          <path d="M540 262 q26 38 0 50 q-26 -12 0 -50" fill="#8ADCFF" stroke="#FFF" strokeWidth="5" />
        </>
      ) : mood === 'peek' ? (
        <ellipse cx="313" cy="446" rx="17" ry="21" fill={INK} />
      ) : (
        <>
          <path d="M265 416 Q265 404 280 407 Q313 413 346 407 Q361 404 361 416 Q362 482 313 482 Q264 482 265 416Z" fill={INK} />
          <path d="M283 464 Q290 442 314 442 Q338 442 344 464 Q334 481 313 481 Q293 481 283 464Z" fill="#F0444A" />
        </>
      )}
    </>
  );
}

function Sparkles() {
  return (
    <svg viewBox="0 0 640 640" className="auth-buddy__sparkles">
      <path d="M70 190 q8 34 42 42 q-34 8 -42 42 q-8 -34 -42 -42 q34 -8 42 -42Z" fill="#FFD43B" />
      <path d="M566 116 q7 28 35 35 q-28 7 -35 35 q-7 -28 -35 -35 q28 -7 35 -35Z" fill="#FF8FA6" />
      <path d="M190 40 q6 24 30 30 q-24 6 -30 30 q-6 -24 -30 -30 q24 -6 30 -30Z" fill="#4CC9F0" />
    </svg>
  );
}
