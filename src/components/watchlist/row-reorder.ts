/**
 * Press and hold a row, then drag it to its new place.
 *
 * Kept out of React: a finger moves far more often than a list should render. Rows
 * are the list's `[data-symbol]` elements. While one is held it follows the finger
 * and the others make room, by transform alone; only when it has landed is the new
 * order handed back, in the same frame the transforms go.
 *
 * Until the hold has lasted long enough nothing is claimed, so a scroll, a tap and a
 * click behave as they always did.
 */

const HOLD_MS = 350;
/** Moving further than this before then is a scroll. */
const SLOP_PX = 8;
/** Matches `[data-reordering]` in foundation.css. */
export const LAND_MS = 200;
/** This close to the top or bottom of the screen, the page scrolls along. */
const EDGE_PX = 110;
const EDGE_SPEED = 14;

interface Drag {
  row: HTMLElement;
  rows: HTMLElement[];
  tops: number[];
  heights: number[];
  from: number;
  to: number;
  startY: number;
  startScroll: number;
  y: number;
}

export function attachRowReorder(list: HTMLElement, { onDrop, instant }: {
  /** The symbols on screen in their new order, and which one was moved. */
  onDrop: (symbols: string[], moved: string) => void;
  instant: () => boolean;
}): () => void {
  let pointer: { id: number; x: number; y: number } | null = null;
  let hold = 0;
  let landing = 0;
  let frame = 0;
  let drag: Drag | null = null;
  let swallowClick = false;

  const release = () => {
    window.clearTimeout(hold);
    hold = 0;
    pointer = null;
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.removeEventListener(type, track);
    window.removeEventListener('keydown', escape, true);
  };

  const clear = () => {
    if (!drag) return;
    delete list.dataset.reordering;
    delete drag.row.dataset.lifted;
    for (const row of drag.rows) row.style.transform = '';
    drag = null;
  };

  const paint = () => {
    if (!drag) return;
    const { row, rows, tops, heights, from, startY, startScroll, y } = drag;
    const last = rows.length - 1;
    const wanted = y - startY + window.scrollY - startScroll;
    const lowest = tops[last]! + heights[last]! - tops[from]! - heights[from]!;
    const offset = Math.max(tops[0]! - tops[from]!, Math.min(lowest, wanted));
    row.style.transform = `translateY(${offset}px)`;

    const top = tops[from]! + offset;
    const bottom = top + heights[from]!;
    const middle = (index: number) => tops[index]! + heights[index]! / 2;
    let to = from;
    while (to < last && bottom > middle(to + 1)) to += 1;
    while (to > 0 && to <= from && top < middle(to - 1)) to -= 1;
    if (to === drag.to) return;
    drag.to = to;
    rows.forEach((other, index) => {
      if (index === from) return;
      const shift = index > from && index <= to ? -heights[from]! : index < from && index >= to ? heights[from]! : 0;
      other.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };

  const scrollAlong = () => {
    if (!drag || !pointer) return;
    const above = EDGE_PX - drag.y;
    const below = drag.y - (window.innerHeight - EDGE_PX);
    const push = above > 0 ? -above : below > 0 ? below : 0;
    if (push) {
      window.scrollBy({ top: Math.max(-1, Math.min(1, push / EDGE_PX)) * EDGE_SPEED, behavior: 'instant' });
      paint();
    }
    frame = window.requestAnimationFrame(scrollAlong);
  };

  const lift = (row: HTMLElement) => {
    hold = 0;
    const rows = [...list.querySelectorAll<HTMLElement>('[data-symbol]')];
    const from = rows.indexOf(row);
    if (!pointer || rows.length < 2 || from < 0) { release(); return; }
    const boxes = rows.map((item) => item.getBoundingClientRect());
    drag = {
      row, rows, from, to: from,
      tops: boxes.map((box) => box.top),
      heights: boxes.map((box) => box.height),
      startY: pointer.y, y: pointer.y, startScroll: window.scrollY,
    };
    swallowClick = true;
    list.dataset.reordering = '';
    row.dataset.lifted = 'held';
    window.getSelection()?.removeAllRanges();
    navigator.vibrate?.(10);
    frame = window.requestAnimationFrame(scrollAlong);
  };

  const land = (keep: boolean) => {
    release();
    window.cancelAnimationFrame(frame);
    if (!drag) return;
    const { row, rows, heights, from } = drag;
    const to = keep ? drag.to : from;
    if (!keep) for (const other of rows) if (other !== row) other.style.transform = '';
    const passed = to > from ? heights.slice(from + 1, to + 1) : heights.slice(to, from);
    const offset = passed.reduce((sum, height) => sum + height, 0) * (to > from ? 1 : -1);
    row.dataset.lifted = 'landing';
    row.style.transform = `translateY(${offset}px)`;
    const finish = () => {
      landing = 0;
      const symbols = rows.map((item) => item.dataset.symbol!);
      const [moved] = symbols.splice(from, 1);
      symbols.splice(to, 0, moved!);
      clear();
      if (to !== from) onDrop(symbols, moved!);
    };
    if (instant()) finish();
    else landing = window.setTimeout(finish, LAND_MS);
  };

  function track(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (event.type !== 'pointermove') { land(event.type === 'pointerup'); return; }
    if (drag) {
      drag.y = event.clientY;
      paint();
      return;
    }
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > SLOP_PX) release();
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !drag) return;
    event.stopPropagation();
    land(false);
  }

  const press = (event: PointerEvent) => {
    swallowClick = false;
    // A second finger, or a press while a row is still landing, starts nothing.
    if (pointer || drag || landing || event.button !== 0 || !event.isPrimary) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element;
    const row = target.closest<HTMLElement>('[data-symbol]');
    if (!row || target.closest('button')) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    hold = window.setTimeout(() => lift(row), HOLD_MS);
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, track);
    window.addEventListener('keydown', escape, true);
  };

  // Not passive: once a row is held, the page must not scroll under it.
  const holdPage = (event: TouchEvent) => { if (drag && event.cancelable) event.preventDefault(); };
  // A long press on a link would otherwise open the browser's menu, or drag the link.
  const holdBack = (event: Event) => { if (drag || (hold && event.type === 'contextmenu')) event.preventDefault(); };
  const afterDrag = (event: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  };

  list.addEventListener('pointerdown', press);
  list.addEventListener('touchmove', holdPage, { passive: false });
  list.addEventListener('contextmenu', holdBack);
  list.addEventListener('dragstart', holdBack);
  list.addEventListener('click', afterDrag, true);
  return () => {
    release();
    window.clearTimeout(landing);
    window.cancelAnimationFrame(frame);
    clear();
    list.removeEventListener('pointerdown', press);
    list.removeEventListener('touchmove', holdPage);
    list.removeEventListener('contextmenu', holdBack);
    list.removeEventListener('dragstart', holdBack);
    list.removeEventListener('click', afterDrag, true);
  };
}
