import {
  persistEntryMemory, rememberScroll, rememberedScroll,
} from './entry-memory';
import { isTabPath, parentPath } from './hierarchy';
import { planNavigation, stepsToHome, type NavEntry } from './plan';

/**
 * The one place this app's browser history is decided.
 *
 * Every write — a `<Link>`, `router.push`, a server redirect — ends in
 * `history.pushState`/`replaceState`, so the rules are applied there, by
 * {@link planNavigation}, instead of at each link. The arrow, the browser's
 * button and an edge swipe then agree by construction: all three are the same
 * step through the same entries.
 *
 * Installed from `instrumentation-client.ts`, before the router's first write.
 * Without it (server, unit tests) everything here falls back to the plain router.
 */

const STATE_KEY = '__portkheaw';
/** A traversal the browser never reported must not hold later writes forever. */
const TRAVERSAL_TIMEOUT_MS = 700;
const RESTORE_TIMEOUT_MS = 4_000;
/** Frames the page must stay tall enough before a restored scroll is final. */
const RESTORE_STABLE_FRAMES = 10;
/** Longest the back animation waits for the previous page to render. */
const COMMIT_WAIT_MS = 400;
const SLIDE_MS = 220;

interface Router { push: (href: string) => void; replace: (href: string) => void }
interface Layer { close: () => void }
type Write = (data: unknown, unused: string, url?: string | URL | null) => void;

/** The entry the app is on, or is about to be on once `queue` has drained. */
let current: NavEntry | null = null;
/** The latest state and URL written for `current`. */
let latest: { state: unknown; href: string } = { state: null, href: '' };
let raw: { push: Write; replace: Write } | null = null;

const layers: Layer[] = [];
let layerTimer: ReturnType<typeof setTimeout> | null = null;
let forceLayers = false;

let traversal: ReturnType<typeof setTimeout> | null = null;
const queue: Array<() => void> = [];

/** Set between asking for Back and the browser answering, so a double tap is one step. */
let leaving: ReturnType<typeof setTimeout> | null = null;
let backFromArrow = false;
let replaying = false;
let slideIn = false;
let onCommit: (() => void) | null = null;
let restore: { y: number; until: number; running: boolean } | null = null;
/** Whether the reader has touched this page. See {@link reconcileLayers}. */
let touched = false;

const newKey = () => Math.random().toString(36).slice(2, 10);

function readEntry(state: unknown): NavEntry | null {
  const value = (state as Record<string, unknown> | null)?.[STATE_KEY] as NavEntry | undefined;
  return value && typeof value.key === 'string' && Array.isArray(value.trail) && value.trail.length > 0
    ? value : null;
}

const withEntry = (state: unknown, entry: NavEntry) => ({ ...(state as object | null), [STATE_KEY]: entry });

function enqueue(operation: () => void) {
  queue.push(operation);
  drain();
}

function drain() {
  while (!traversal && queue.length > 0) queue.shift()!();
}

function endTraversal() {
  if (traversal) clearTimeout(traversal);
  traversal = null;
  drain();
}

/** Moves through history without the router, or the reader, noticing. */
function stepSilently(delta: number) {
  enqueue(() => {
    traversal = setTimeout(endTraversal, TRAVERSAL_TIMEOUT_MS);
    window.history.go(delta);
  });
}

function write(kind: 'push' | 'replace', state: unknown, url?: string | URL | null) {
  if (!raw || !current) return;
  const target = new URL(url ?? latest.href, window.location.href);
  const before = current;
  const plan = planNavigation(before, kind, target.pathname, newKey);
  current = plan.entry;
  latest = { state, href: target.href };
  if (plan.entry !== before) {
    cancelRestore();
    slideIn = plan.entry.trail.length > before.trail.length && !isTabPath(target.pathname);
  }
  if (plan.go < 0) stepSilently(plan.go);
  const method = raw[plan.method];
  enqueue(() => method(withEntry(state, plan.entry), '', target.href));
}

/* ------------------------------------------------------------------ popups */

/**
 * Makes the number of extra history entries equal the number of open popups.
 *
 * Counting, rather than one entry owned by each popup, is what makes closing
 * with X, swapping one dialog for another, and following a link from inside a
 * dialog all come out right with no case of their own.
 */
function reconcileLayers() {
  if (layerTimer) clearTimeout(layerTimer);
  layerTimer = null;
  if (!raw || !current) return;
  const { replace, push } = raw;
  const { state, href } = latest;
  const missing = layers.length - current.layers;
  if (missing > 0) {
    /*
     * Browsers skip, on Back, an entry whose page added another one before the
     * reader touched it. A popup that opened by itself therefore waits for the
     * first tap; adding its entry sooner would make Back leave the page.
     */
    if (!touched && !forceLayers) return;
    for (let count = 0; count < missing; count += 1) {
      const entry: NavEntry = { ...current, layers: current.layers + 1 };
      current = entry;
      enqueue(() => push(withEntry(state, entry), '', href));
    }
  } else if (missing < 0) {
    const entry: NavEntry = { ...current, layers: layers.length };
    current = entry;
    stepSilently(missing);
    // The page may have changed its own URL while the popup was open.
    enqueue(() => replace(withEntry(state, entry), '', href));
  }
  forceLayers = false;
}

function scheduleLayers(delay = 0) {
  if (!raw) return;
  if (layerTimer) clearTimeout(layerTimer);
  layerTimer = setTimeout(reconcileLayers, delay);
}

/** Registers something floating above the page. Returns its removal. */
export function openLayer(close: () => void): () => void {
  const layer: Layer = { close };
  layers.push(layer);
  scheduleLayers();
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    scheduleLayers();
  };
}

/* ------------------------------------------------------------------ scroll */

function cancelRestore() {
  if (restore && current) rememberScroll(current.key, window.scrollY);
  restore = null;
}

function runRestore() {
  if (!restore || restore.running) return;
  const job = restore;
  job.running = true;
  let stable = 0;
  const step = () => {
    if (restore !== job) return;
    const room = document.documentElement.scrollHeight - window.innerHeight;
    const target = Math.max(0, Math.min(job.y, room));
    if (Math.abs(window.scrollY - target) > 1) window.scrollTo({ top: target, behavior: 'instant' });
    stable = room >= job.y ? stable + 1 : 0;
    if (stable >= RESTORE_STABLE_FRAMES) { restore = null; return; }
    // Content still loading: keep the reader's place, not wherever it was cut short.
    if (Date.now() > job.until) { cancelRestore(); return; }
    window.requestAnimationFrame(step);
  };
  step();
}

/* ------------------------------------------------------------------- moves */

function isAppleTouch(): boolean {
  return /iP(hone|ad|od)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

const motionAllowed = () => !document.documentElement.hasAttribute('data-reduce-motion');

/**
 * Whether this Back should slide the page away. An edge swipe has already done
 * so itself: browsers that say so are believed, and on iOS, where older versions
 * say nothing, only the in-app arrow animates.
 */
function shouldSlideOut(event: PopStateEvent, from: NavEntry, to: NavEntry, arrow: boolean): boolean {
  if (to.trail.length >= from.trail.length || isTabPath(from.trail[from.trail.length - 1])) return false;
  if (!motionAllowed() || typeof document.startViewTransition !== 'function') return false;
  if (arrow) return true;
  return event.hasUAVisualTransition === false && !isAppleTouch();
}

function replayWithSlide(state: unknown) {
  const root = document.documentElement;
  root.dataset.navBack = '';
  const transition = document.startViewTransition(() => {
    const committed = new Promise<void>((resolve) => { onCommit = resolve; });
    replaying = true;
    try { window.dispatchEvent(new PopStateEvent('popstate', { state })); } finally { replaying = false; }
    return Promise.race([committed, new Promise<void>((resolve) => { setTimeout(resolve, COMMIT_WAIT_MS); })]);
  });
  transition.ready.catch(() => undefined);
  transition.updateCallbackDone.catch(() => undefined);
  const clear = () => { delete root.dataset.navBack; };
  transition.finished.then(clear, clear);
}

function onPopState(event: PopStateEvent) {
  if (replaying || !raw || !current) return;
  if (traversal) {
    event.stopImmediatePropagation();
    endTraversal();
    return;
  }
  if (leaving) clearTimeout(leaving);
  leaving = null;
  const arrow = backFromArrow;
  backFromArrow = false;

  const from = current;
  const to = readEntry(event.state) ?? { key: newKey(), layers: 0, trail: [window.location.pathname] };

  if (to.key === from.key) {
    // Only a popup's entry was left or re-entered: the page itself stays put.
    event.stopImmediatePropagation();
    current = to;
    raw.replace(withEntry(latest.state, to), '', latest.href);
    for (const layer of layers.slice(to.layers).reverse()) layer.close();
    // One that declined to close (it is saving) gets its entry back.
    forceLayers = true;
    scheduleLayers(60);
    return;
  }

  current = to;
  latest = { state: event.state, href: window.location.href };
  touched = false;
  slideIn = false;
  restore = { y: rememberedScroll(to.key), until: Date.now() + RESTORE_TIMEOUT_MS, running: false };
  // The same pathname on both sides never re-renders the route, so nothing commits.
  if (to.trail[to.trail.length - 1] === from.trail[from.trail.length - 1]) setTimeout(runRestore, 120);
  if (shouldSlideOut(event, from, to, arrow)) {
    event.stopImmediatePropagation();
    replayWithSlide(event.state);
  }
}

/** Called by the runtime once a route is on screen, before it is painted. */
export function commitNavigation(content: HTMLElement | null) {
  if (!raw) return;
  touched = false;
  runRestore();
  if (slideIn && content && motionAllowed() && typeof content.animate === 'function') {
    content.animate(
      [{ transform: 'translateX(30%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: SLIDE_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
  }
  slideIn = false;
  onCommit?.();
  onCommit = null;
  scheduleLayers();
}

function traverse(delta: number) {
  leaving = setTimeout(() => { leaving = null; backFromArrow = false; }, TRAVERSAL_TIMEOUT_MS);
  enqueue(() => window.history.go(delta));
}

/** Every back arrow: one step back in the app, or up to the parent page. */
export function goBack(router: Router, parent?: string) {
  if (leaving) return;
  reconcileLayers();
  if (current && (current.layers > 0 || current.trail.length > 1)) {
    backFromArrow = true;
    traverse(-1);
    return;
  }
  router.replace(parent ?? parentPath(window.location.pathname));
}

/** Returns to the Home already underneath. False when the caller must navigate. */
export function returnToHome(href: string): boolean {
  if (href !== '/' || !current) return false;
  if (leaving) return true;
  reconcileLayers();
  const steps = stepsToHome(current);
  if (steps === 0) return false;
  traverse(steps);
  return true;
}

export const currentEntryKey = (): string | null => current?.key ?? null;

/* ----------------------------------------------------------------- install */

/** Returns its own removal, which only tests need. */
export function installNavigation(): () => void {
  if (typeof window === 'undefined' || raw) return () => undefined;
  const { history } = window;
  raw = { push: history.pushState.bind(history), replace: history.replaceState.bind(history) };
  const stored = readEntry(history.state);
  current = stored ?? { key: newKey(), layers: 0, trail: [window.location.pathname] };
  latest = { state: history.state, href: window.location.href };
  if (stored) restore = { y: rememberedScroll(stored.key), until: Date.now() + RESTORE_TIMEOUT_MS, running: false };
  history.scrollRestoration = 'manual';
  history.pushState = (state, _unused, url) => write('push', state, url);
  history.replaceState = (state, _unused, url) => write('replace', state, url);

  const listeners = new AbortController();
  const { signal } = listeners;
  // Capture, and registered before the router's own listener.
  window.addEventListener('popstate', onPopState, { capture: true, signal });
  window.addEventListener('scroll', () => {
    if (current && !restore) rememberScroll(current.key, window.scrollY);
  }, { passive: true, signal });
  for (const type of ['wheel', 'touchmove', 'keydown'] as const) {
    window.addEventListener(type, cancelRestore, { passive: true, signal });
  }
  const onTouch = () => {
    if (touched) return;
    touched = true;
    if (current && layers.length > current.layers) scheduleLayers();
  };
  for (const type of ['click', 'keydown'] as const) window.addEventListener(type, onTouch, { capture: true, signal });
  window.addEventListener('pagehide', persistEntryMemory, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistEntryMemory();
  }, { signal });

  return () => {
    listeners.abort();
    Reflect.deleteProperty(history, 'pushState');
    Reflect.deleteProperty(history, 'replaceState');
    raw = null;
    current = null;
  };
}
