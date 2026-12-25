// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FloatingDock from './FloatingDock';
import { CANCEL_PX, HOLD_MS, SLOP_PX } from './useDockGesture';
import { adminNavItem, isNavItemActive, primaryNavItems } from '@/src/config/navigation';

const pathname = vi.hoisted(() => ({ current: '/' }));
const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...rest }: React.ComponentProps<'a'> & { href: string; prefetch?: boolean }) =>
    <a href={href} data-prefetch={String(prefetch)} {...rest}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

/**
 * Signed in unless a case says otherwise: that is the state every existing
 * gesture and geometry case was written against, and it must keep behaving
 * exactly as it did.
 */
async function render(path: string, authenticated = true, isAdmin = false) {
  pathname.current = path;
  await act(async () => root.render(<FloatingDock authenticated={authenticated} isAdmin={isAdmin} />));
}

const links = () => Array.from(container.querySelectorAll('a'));
const slots = () => Array.from(container.querySelectorAll<HTMLElement>('li.dock__slot'));
const dockEl = () => container.querySelector<HTMLElement>('nav.dock')!;
const pill = () => container.querySelector<HTMLElement>('.dock__pill')!;
/** The slot the pill is drawn over; fractional while it is between two. */
const pillAt = () => Number(/translateX\((-?[\d.e-]+)%\)/.exec(pill().style.transform)![1]) / 100;
const tints = () => links().map((link) => Number(link.style.getPropertyValue('--p')));

/* jsdom has no layout engine, so the row is given the box it has at 320px. */
const ROW = { left: 24, top: 640, width: 272, height: 70 };

function layOutDock() {
  container.querySelector<HTMLElement>('.dock__list')!.getBoundingClientRect = () => ({
    ...ROW, x: ROW.left, y: ROW.top, right: ROW.left + ROW.width, bottom: ROW.top + ROW.height,
    toJSON: () => ({}),
  });
}

/** Centre of slot `index` (fractions allowed), in the coordinates above. */
const slotCenter = (index: number) => ({
  x: ROW.left + ((index + 0.5) * ROW.width) / links().length,
  y: ROW.top + ROW.height / 2,
});

/**
 * jsdom implements no `PointerEvent`, so the pointer fields React copies onto
 * its synthetic event are added to a MouseEvent by hand. React reads them off
 * the native event, so the component sees exactly what a browser would send.
 */
function pointer(
  type: string,
  { x = 0, y = 0, pointerId = 1, button = 0, pointerType = 'touch' } = {},
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event;
}

const fire = (target: Element, event: Event) => act(() => { target.dispatchEvent(event); });

/** A click as a browser synthesises one after a real press. */
const clickEvent = (detail = 1) =>
  new MouseEvent('click', { bubbles: true, cancelable: true, detail });

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  push.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.documentElement.removeAttribute('data-reduce-motion');
});

describe('FloatingDock navigation', () => {
  it('renders every destination from the shared menu configuration, in order', async () => {
    await render('/');
    expect(links().map((link) => link.getAttribute('href')))
      .toEqual(['/', '/watchlist', '/search', '/portfolio', '/tools']);
    expect(primaryNavItems).toHaveLength(5);
  });

  it('is a single labelled navigation landmark', async () => {
    await render('/');
    const navs = container.querySelectorAll('nav');
    expect(navs).toHaveLength(1);
    expect(navs[0].getAttribute('aria-label')).toBe('เมนูหลัก');
    expect(container.querySelectorAll('nav nav')).toHaveLength(0);
  });

  it('marks the current page, including a nested route', async () => {
    await render('/tools/what-if');
    const current = links().filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('href')).toBe('/tools');
  });

  it('keeps overview selected only on overview', async () => {
    await render('/watchlist');
    const current = links().filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.getAttribute('href'))).toEqual(['/watchlist']);
  });

  it('never puts a button role or a menu affordance on a link', async () => {
    await render('/');
    for (const link of links()) {
      expect(link.getAttribute('role')).toBeNull();
      expect(link.getAttribute('aria-haspopup')).toBeNull();
      expect(link.getAttribute('href')).toBeTruthy();
      // Links navigate on their own; a click handler faking it would break
      // middle-click, Ctrl-click and "open in new tab".
      expect(link.getAttribute('onclick')).toBeNull();
    }
  });
});

/* Regression 1 — the reported handset defect. */
describe('the active item is the same size as every other item', () => {
  const styles = readFileSync(resolve('app/globals.css'), 'utf8');

  it('gives every slot the same share, whatever the route', async () => {
    await render('/watchlist');
    for (const slot of slots()) expect(slot.getAttribute('style')).toBeNull();
    expect(styles).toMatch(/\.dock__slot\s*\{[^}]*flex:\s*1 1 0;/);
  });

  it('shows icons only, while every link keeps its full name', async () => {
    await render('/tools/monte-carlo');
    expect(dockEl().textContent).toBe('');
    const names = primaryNavItems.map((item) => item.name);
    expect(links().map((link) => link.getAttribute('aria-label'))).toEqual(names);
    expect(links().map((link) => link.title)).toEqual(names);
  });
});

describe('the highlight follows the route', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const settle = () => act(async () => { vi.advanceTimersByTime(2000); });

  it('starts on the current page, on the server and after mount', async () => {
    pathname.current = '/portfolio';
    const html = renderToString(<FloatingDock authenticated isAdmin={false} />);
    expect(html).toContain('translateX(300%)');
    await render('/portfolio');
    expect(pillAt()).toBe(3);
    expect(tints()).toEqual([0, 0, 0, 1, 0]);
  });

  it('springs to a route changed from outside, such as Back', async () => {
    await render('/portfolio');
    await render('/watchlist');
    await act(async () => { vi.advanceTimersByTime(60); });
    // Under way, not teleported and not finished.
    expect(pillAt()).toBeLessThan(3);
    expect(pillAt()).toBeGreaterThan(1);
    await settle();
    expect(pillAt()).toBe(1);
    expect(tints()).toEqual([0, 1, 0, 0, 0]);
  });

  it('highlights nothing on a page outside every destination', async () => {
    await render('/settings');
    expect(pill().style.opacity).toBe('0');
    expect(tints()).toEqual([0, 0, 0, 0, 0]);
    // And appears in place, rather than sliding in from the first slot.
    await render('/tools');
    await act(async () => { vi.advanceTimersByTime(20); });
    expect(pillAt()).toBe(4);
    await settle();
    expect(pill().style.opacity).toBe('1');
  });

  it('jumps without a frame of motion when the reader asks for reduced motion', async () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    await render('/');
    await render('/tools');
    expect(pillAt()).toBe(4);
    expect(pill().style.transform).toContain('scale(1, 1)');
  });

  it('returns to the real page when a navigation goes nowhere', async () => {
    await render('/');
    // `push` is a stub, so the route never changes.
    await fire(links()[3], clickEvent());
    await settle();
    expect(push).toHaveBeenCalledWith('/portfolio');
    expect(pillAt()).toBe(0);
  });
});

describe('press-and-drag selection', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  const advance = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  async function pressAt(index: number, init = {}) {
    layOutDock();
    await fire(dockEl(), pointer('pointerdown', { ...slotCenter(index), ...init }));
  }
  const move = (at: { x: number; y: number }, init = {}) => fire(dockEl(), pointer('pointermove', { ...at, ...init }));
  const release = (at: { x: number; y: number }, init = {}) => fire(dockEl(), pointer('pointerup', { ...at, ...init }));

  it('selects once, at once, on a tap', async () => {
    await render('/');
    await pressAt(3);
    await release(slotCenter(3));
    expect(push).not.toHaveBeenCalled();
    await fire(links()[3], clickEvent());
    expect(push.mock.calls).toEqual([['/portfolio']]);
  });

  it('starts following after the hold, and not before', async () => {
    await render('/');
    await pressAt(2);
    await advance(HOLD_MS - 1);
    expect(pillAt()).toBe(0);
    await advance(300);
    expect(pillAt()).toBeGreaterThan(1.5);
    expect(push).not.toHaveBeenCalled();
  });

  it('starts following at once when moved past the slop', async () => {
    await render('/');
    await pressAt(0);
    const from = slotCenter(0);
    await move({ x: from.x + SLOP_PX, y: from.y });
    await advance(50);
    expect(pillAt()).toBe(0);
    await move(slotCenter(1.4));
    await advance(100);
    expect(pillAt()).toBeGreaterThan(0.5);
  });

  it('goes to the nearest destination on release, exactly once', async () => {
    await render('/');
    await pressAt(0);
    await move(slotCenter(2.6));
    await release(slotCenter(2.6));
    expect(push.mock.calls).toEqual([['/portfolio']]);
    // The click the browser raises afterwards is not a second selection.
    const ghost = clickEvent();
    await fire(links()[3], ghost);
    expect(ghost.defaultPrevented).toBe(true);
    // Enter on a focused link never follows a drag, so it always counts.
    await fire(links()[1], clickEvent(0));
    expect(push.mock.calls).toEqual([['/portfolio'], ['/watchlist']]);
  });

  it('stays within the row past either end', async () => {
    await render('/');
    await pressAt(3);
    await move({ x: 2000, y: slotCenter(0).y });
    await release({ x: 2000, y: slotCenter(0).y });
    expect(push.mock.calls).toEqual([['/tools']]);
  });

  it('cancels when released too far above, and the pill goes home first', async () => {
    await render('/');
    await pressAt(3);
    const near = { x: slotCenter(3).x, y: slotCenter(3).y - CANCEL_PX };
    await move(near);
    await advance(1000);
    expect(pillAt()).toBeCloseTo(3);
    const away = { ...near, y: near.y - 1 };
    await move(away);
    await advance(2000);
    expect(pillAt()).toBe(0);
    await release(away);
    expect(push).not.toHaveBeenCalled();
  });

  it('cancels when the pointer is taken away', async () => {
    await render('/');
    await pressAt(3);
    await advance(HOLD_MS);
    await fire(dockEl(), pointer('pointercancel', slotCenter(3)));
    await advance(2000);
    expect(push).not.toHaveBeenCalled();
    expect(pillAt()).toBe(0);
  });

  it('hears a mouse that is released outside the bar', async () => {
    await render('/');
    await pressAt(2);
    act(() => { window.dispatchEvent(pointer('pointerup', { x: 5, y: 5 })); });
    await advance(1000);
    // The hold timer died with the press: nothing is following anybody.
    expect(pillAt()).toBe(0);
  });

  it('ignores a second finger and a secondary button', async () => {
    await render('/');
    await pressAt(1, { button: 2 });
    await move(slotCenter(4));
    expect(push).not.toHaveBeenCalled();
    await pressAt(0);
    await pressAt(4, { pointerId: 2 });
    await release(slotCenter(4), { pointerId: 2 });
    await move(slotCenter(1));
    await release(slotCenter(1));
    expect(push.mock.calls).toEqual([['/watchlist']]);
  });

  it('leaves nothing running after an unmount mid-drag', async () => {
    await render('/');
    await pressAt(0);
    await move(slotCenter(3));
    const at = slotCenter(3);
    act(() => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
    act(() => { window.dispatchEvent(pointer('pointerup', at)); });
    expect(push).not.toHaveBeenCalled();
  });
});

/* Regression 6 — the dock stays operable without a pointer at all. */
describe('keyboard operation', () => {
  it('is reachable, focusable and named for every destination', async () => {
    await render('/');
    for (const link of links()) {
      expect(link.tabIndex).toBe(0);
      expect(link.getAttribute('tabindex')).not.toBe('-1');
      expect(link.getAttribute('aria-label')).toBeTruthy();
    }
    links()[1].focus();
    expect(document.activeElement).toBe(links()[1]);
  });

  it('navigates on Enter, and leaves a modified click to the browser', async () => {
    await render('/');
    await fire(links()[4], clickEvent(0));
    expect(push.mock.calls).toEqual([['/tools']]);
    const newTab = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ctrlKey: true });
    // Read before jsdom is asked to follow the link itself.
    let prevented = true;
    window.addEventListener('click', (event) => { prevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
    await fire(links()[4], newTab);
    expect(prevented).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe('active-route mapping', () => {
  it.each([
    ['/', '/', true],
    ['/watchlist', '/', false],
    ['/watchlist', '/watchlist', true],
    ['/stock/AAPL', '/watchlist', false],
    ['/tools/monte-carlo', '/tools', true],
    ['/toolsomething', '/tools', false],
  ])('%s against %s', (path, href, expected) => {
    expect(isNavItemActive(path, href)).toBe(expected);
  });
});

const read = (path: string) => readFileSync(resolve(path), 'utf8');

describe('hiding while the reader scrolls down', () => {
  const scrollTo = (y: number) => act(async () => {
    vi.stubGlobal('scrollY', y);
    window.dispatchEvent(new Event('scroll'));
  });
  const hidden = () => dockEl().hasAttribute('data-hidden');

  beforeEach(() => {
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('scrollY', 0);
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3_000 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document.documentElement, 'scrollHeight');
  });

  it('leaves on the way down and returns on the way up', async () => {
    await render('/');
    expect(hidden()).toBe(false);
    await scrollTo(400);
    expect(hidden()).toBe(true);
    await scrollTo(395); // a trembling thumb is not a change of direction
    expect(hidden()).toBe(true);
    await scrollTo(380);
    expect(hidden()).toBe(false);
  });

  it('always shows at both ends of the page', async () => {
    await render('/');
    await scrollTo(1_000);
    expect(hidden()).toBe(true);
    await scrollTo(2_190);
    expect(hidden()).toBe(false);
    await scrollTo(1_000);
    await scrollTo(1_500);
    expect(hidden()).toBe(true);
    await scrollTo(0);
    expect(hidden()).toBe(false);
  });

  it('comes back for a keyboard reader who tabs into it', () => {
    expect(read('app/globals.css')).toContain('.dock[data-hidden]:not(:has(:focus-visible)) {');
  });
});

describe('the shell it replaces', () => {
  const shell = read('src/components/layout/MainLayout.tsx');

  it('renders the dock and nothing of the navigation it replaced', () => {
    // The session state is passed in rather than discovered: the dock decides
    // which destinations to offer from it, and a client component that went
    // looking for a session itself would both cost a round trip per page and
    // hydrate against markup the server rendered differently.
    expect(shell).toContain('<FloatingDock authenticated={authenticated} isAdmin={isAdmin} />');
    expect(shell).not.toContain('Sidebar');
    expect(shell).not.toContain('BottomNav');
    for (const path of ['src/components/layout/Sidebar.tsx', 'src/components/layout/BottomNav.tsx']) {
      expect(() => read(path)).toThrow();
    }
  });

  it('reserves the dock its space instead of letting it cover the page', () => {
    expect(shell).toContain('pb-[var(--dock-clearance)]');
    const styles = read('app/globals.css');
    expect(styles).toContain('--dock-clearance:');
    expect(styles).toContain('--dock-inset: max(12px, env(safe-area-inset-bottom));');
    // Solid by default: the glass is an enhancement, gated on support and on the
    // reader not having asked for less transparency.
    expect(styles).toMatch(/@supports \(backdrop-filter: blur\(1px\)\) \{\s*\.dock \{/);
    expect(styles).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{\s*\.dock \{\s*background: var\(--surface-elevated\);\s*backdrop-filter: none;/);
    const dock = styles.slice(styles.indexOf('.dock {'));
    const body = dock.slice(0, dock.indexOf('}'));
    expect(body).toContain('background: var(--surface-elevated);');
    expect(body).not.toContain('backdrop-filter');
  });

  it('declares no menu of its own', () => {
    const dock = read('src/components/layout/FloatingDock.tsx');
    expect(dock).toContain("from '@/src/config/navigation'");
    for (const item of primaryNavItems) expect(dock).not.toContain(item.name);
    // Keyed by route, never by array position.
    expect(dock).toContain('key={item.href}');
  });
});

/* Regression 2 and 7 — the same capsule, in the same place, on every route. */
describe('dock placement and content clearance', () => {
  const styles = read('app/globals.css');
  const shell = read('src/components/layout/MainLayout.tsx');

  it('pins the capsule to the viewport, so no page can move it', () => {
    const rule = styles.slice(styles.indexOf('\n.dock {'));
    const body = rule.slice(0, rule.indexOf('\n}'));
    expect(body).toContain('position: fixed;');
    expect(body).toContain('bottom: var(--dock-inset);');
    expect(body).toContain('left: 50%;');
    // Centred on the viewport and inset from both edges: it cannot overflow at
    // 320px any more than it can at 1440px.
    expect(body).toContain('width: min(420px, calc(100% - 32px));');
  });

  it('reserves the dock exactly once, in the shell and nowhere else', () => {
    // Every route renders through this one <main>, Stock Detail included.
    expect(shell).toContain('pb-[var(--dock-clearance)]');
    expect(shell.match(/pb-\[var\(--dock-clearance\)\]/g)).toHaveLength(1);
  });

  it('leaves Stock Detail no bottom padding of its own', () => {
    const stockDetail = read('src/components/stock/StockDetailClient.tsx');
    // `pb-20` here stacked 80px on top of the shell's clearance — an empty band
    // above the capsule that existed on this route and no other.
    expect(stockDetail).not.toMatch(/className="pb-20"/);
    expect(stockDetail).not.toMatch(/\bpb-\[var\(--dock-clearance\)\]/);
  });

  it('derives the clearance from the capsule and the safe area, in one place', () => {
    expect(styles).toContain('--dock-clearance: calc(var(--dock-height) + var(--dock-inset) + 20px);');
    // The safe area is read once, by the inset every other measurement builds on.
    expect(styles.match(/--dock-inset:/g)).toHaveLength(1);
  });

  it('darkens the selected icon in light themes, where the tint costs contrast', () => {
    expect(styles).toContain('html[data-appearance="light"] .dock__item { --dock-ink: var(--accent-active); }');
  });

  it('owns one-finger movement but leaves pinch zoom to the browser', () => {
    const rule = styles.slice(styles.indexOf('\n.dock {'));
    expect(rule.slice(0, rule.indexOf('\n}'))).toContain('touch-action: pinch-zoom;');
  });
});

/**
 * What the dock offers a reader with no session.
 *
 * `/stock/{symbol}` stayed public so a link from a search engine or a chat
 * lands somewhere real. Four of the five primary destinations now need a
 * session, and this is what stops that reader meeting four buttons that bounce
 * them to a login form.
 */
describe('FloatingDock without a session', () => {
  it('offers search and a way in, and nothing that would bounce', async () => {
    await render('/stock/AAPL', false);

    const hrefs = links().map((link) => link.getAttribute('href'));
    expect(hrefs).toHaveLength(2);
    expect(hrefs[0]).toBe('/search');
    expect(hrefs[1]).toMatch(/^\/auth\/sign-in\?next=/);
    // Named for the reader, not merely present: the accessible name is what a
    // screen reader announces.
    expect(links().map((link) => link.getAttribute('aria-label'))).toEqual(['ค้นหา', 'เข้าสู่ระบบ']);
  });

  it('returns the reader to the page they were reading', async () => {
    await render('/stock/RKLB', false);

    const signIn = links()[1].getAttribute('href')!;
    expect(new URL(signIn, 'https://portkheaw.app').searchParams.get('next')).toBe('/stock/RKLB');
  });

  it('encodes a path that would otherwise break the query string', async () => {
    await render('/stock/BRK.B', false);

    // Read back through URL rather than compared as a string: what matters is
    // that the server parses out the original path, not how it was spelled.
    const signIn = links()[1].getAttribute('href')!;
    expect(new URL(signIn, 'https://portkheaw.app').searchParams.get('next')).toBe('/stock/BRK.B');
  });

  it('keeps the capsule, so there is always somewhere to go', async () => {
    await render('/stock/AAPL', false);
    expect(dockEl()).not.toBeNull();
    expect(slots()).toHaveLength(2);
  });

  it('changes nothing at all for a signed-in reader', async () => {
    await render('/', true);

    expect(links().map((link) => link.getAttribute('href')))
      .toEqual(primaryNavItems.map((item) => item.href));
    expect(slots()).toHaveLength(5);
  });

  it('sends a long-press release to the anonymous destination under it', async () => {
    vi.useFakeTimers();
    await render('/stock/AAPL', false);

    /*
     * The drag path looks its destination up by slot INDEX. If it had kept
     * reading `primaryNavItems`, releasing over slot 1 of a two-slot dock
     * would navigate to /watchlist — a page this reader cannot open — and no
     * type error would have said so.
     */
    const dock = dockEl();
    layOutDock();
    await fire(dock, pointer('pointerdown', slotCenter(1)));
    await act(async () => { vi.advanceTimersByTime(HOLD_MS); });
    await fire(dock, pointer('pointerup', slotCenter(1)));

    expect(push).toHaveBeenCalledTimes(1);
    expect(String(push.mock.calls[0][0])).toMatch(/^\/auth\/sign-in\?next=/);
  });
});

describe('FloatingDock for an administrator', () => {
  const hrefs = () => links().map((link) => link.getAttribute('href'));

  it('adds the operator console after the five every reader has', async () => {
    await render('/', true, true);
    expect(hrefs()).toEqual([...primaryNavItems.map((item) => item.href), '/admin']);
    expect(links()[5].getAttribute('aria-label')).toBe(adminNavItem.name);
    expect(links()[5].dataset.prefetch).toBe('false');
  });

  it('offers it to nobody else', async () => {
    await render('/', true, false);
    expect(hrefs()).not.toContain('/admin');
    // A role without a session is a contradiction, and resolves to signed out.
    await render('/stock/AAPL', false, true);
    expect(hrefs()).not.toContain('/admin');
  });

  it('takes the role from the server, in the root layout', () => {
    expect(read('app/layout.tsx')).toContain('isAdmin={entitlement.isAdmin}');
  });

  it('stays selected on every page of the console', async () => {
    await render('/admin/refunds', true, true);
    expect(pillAt()).toBe(5);
    expect(links()[5].getAttribute('aria-current')).toBe('page');
  });

  it('opens when a drag from another slot is released over it', async () => {
    vi.useFakeTimers();
    await render('/', true, true);
    layOutDock();
    await fire(dockEl(), pointer('pointerdown', slotCenter(0)));
    await act(async () => { vi.advanceTimersByTime(HOLD_MS); });
    await fire(dockEl(), pointer('pointermove', slotCenter(5)));
    await fire(dockEl(), pointer('pointerup', slotCenter(5)));
    expect(push).toHaveBeenCalledExactlyOnceWith('/admin');
  });
});
