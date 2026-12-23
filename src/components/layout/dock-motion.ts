/**
 * The dock highlight's physics, kept out of React.
 *
 * Positions are in SLOTS, not pixels: slot 2 is `2`, halfway to slot 3 is `2.5`.
 * The pill is one slot wide, so CSS places it with a percentage and nothing here
 * has to be re-measured on resize. Everything is written straight to the DOM.
 */

const REST = { stiffness: 420, damping: 28 };
/** Stiffer while dragging, so the pill stays under the finger. */
const DRAG = { stiffness: 1400, damping: 62 };
const LIFT = { stiffness: 500, damping: 26 };
/** Most the pill stretches, reached at `STRETCH_SPEED` px/s. */
const MAX_STRETCH = 0.22;
const STRETCH_SPEED = 2500;
const TICK = 1 / 240;

interface Spring { p: number; v: number; to: number }

const spring = (): Spring => ({ p: 0, v: 0, to: 0 });
const snap = (s: Spring) => { s.p = s.to; s.v = 0; };
const atRest = (s: Spring) => Math.abs(s.to - s.p) < 0.002 && Math.abs(s.v) < 0.02;

function step(s: Spring, { stiffness, damping }: typeof REST, dt: number) {
  s.v += (stiffness * (s.to - s.p) - damping * s.v) * dt;
  s.p += s.v * dt;
}

export type DockMotion = ReturnType<typeof createDockMotion>;

export function createDockMotion(list: HTMLElement, pill: HTMLElement) {
  const items = list.getElementsByClassName('dock__item') as HTMLCollectionOf<HTMLElement>;
  const x = spring();
  const lift = spring();
  /** 0 on a route that belongs to no destination, where nothing is highlighted. */
  const shown = spring();
  let dragging = false;
  let slotWidth = 0;
  let raf = 0;
  let last = 0;

  function paint() {
    const stretch = Math.min(Math.abs(x.v * slotWidth) / STRETCH_SPEED, 1) * MAX_STRETCH;
    const scale = 1 + lift.p * 0.1;
    const visible = Math.min(1, Math.max(0, shown.p));
    pill.style.transform = `translateX(${x.p * 100}%) scale(${scale * (1 + stretch)}, ${scale * (1 - stretch / 2)})`;
    pill.style.opacity = String(visible);
    for (let i = 0; i < items.length; i += 1) {
      items[i].style.setProperty('--p', (visible * Math.max(0, 1 - Math.abs(i - x.p))).toFixed(3));
    }
  }

  function frame(now: number) {
    let dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    for (; dt > 0; dt -= TICK) {
      const h = Math.min(dt, TICK);
      step(x, dragging ? DRAG : REST, h);
      step(lift, LIFT, h);
      step(shown, LIFT, h);
    }
    const settled = [x, lift, shown].every(atRest);
    if (settled) [x, lift, shown].forEach(snap);
    paint();
    raf = settled ? 0 : requestAnimationFrame(frame);
  }

  function run(instant: boolean) {
    // Appearing from nothing: start in place rather than sliding from a stale slot.
    if (shown.p < 0.01) snap(x);
    if (instant) {
      cancelAnimationFrame(raf);
      raf = 0;
      [x, lift, shown].forEach(snap);
      paint();
    } else if (!raf) {
      slotWidth = pill.offsetWidth;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  return {
    /** Tracks a finger at `position` (in slots). */
    follow(position: number, instant: boolean) {
      dragging = true;
      x.to = position;
      lift.to = shown.to = 1;
      run(instant);
    },
    /** Comes to rest on `index`, or fades out when it is -1. */
    settle(index: number, instant: boolean) {
      dragging = false;
      if (index >= 0) x.to = index;
      lift.to = 0;
      shown.to = index >= 0 ? 1 : 0;
      run(instant);
    },
    destroy() { cancelAnimationFrame(raf); },
  };
}
