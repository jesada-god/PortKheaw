// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_PX, HOLD_MS } from '@/src/components/layout/useDockGesture';
import { OpsShell } from './OpsShell';

const pathname = vi.hoisted(() => ({ current: '/admin' }));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current, useRouter: () => ({ push }) }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...rest }: React.ComponentProps<'a'> & { href: string; prefetch?: boolean }) =>
    <a href={href} data-prefetch={String(prefetch)} {...rest}>{children}</a>,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const showModal = vi.fn();
const COUNTS = Promise.resolve({ support: 3, refunds: null, billing: null });

const bar = () => container.querySelector<HTMLElement>('nav.ops-dock')!;
const items = () => Array.from(bar().querySelectorAll<HTMLElement>('.dock__item'));
const pillAt = () => Number(/translateX\((-?[\d.e-]+)%\)/.exec(bar().querySelector<HTMLElement>('.dock__pill')!.style.transform)![1]) / 100;

function pointer(type: string, slot: number, dy = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: (slot + 0.5) * 60, clientY: 700 + dy });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}
const fire = (target: EventTarget, event: Event) => act(async () => { target.dispatchEvent(event); });
const hold = async (slot: number) => {
  await fire(items()[slot], pointer('pointerdown', slot));
  await act(async () => { vi.advanceTimersByTime(HOLD_MS + 1); });
};

async function render(path: string) {
  pathname.current = path;
  await act(async () => root.render(<OpsShell counts={COUNTS}><p>page</p></OpsShell>));
  bar().querySelector<HTMLElement>('.dock__list')!.getBoundingClientRect = () => ({ left: 0, top: 670, width: 300, height: 64, right: 300, bottom: 734, x: 0, y: 670, toJSON: () => ({}) });
}

beforeEach(() => {
  vi.useFakeTimers();
  // Motion off: the highlight lands at once, so its place can be asserted.
  document.documentElement.setAttribute('data-reduce-motion', 'true');
  HTMLDialogElement.prototype.showModal = showModal;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  push.mockClear();
  showModal.mockClear();
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); document.documentElement.removeAttribute('data-reduce-motion'); });

it('goes back to the app from the logo, on a phone and on a wide screen', async () => {
  await render('/admin/billing');
  expect(Array.from(container.querySelectorAll('.ops-brand')).map((logo) => logo.getAttribute('href'))).toEqual(['/', '/']);
});

describe('the console bar', () => {
  it('opens the slot a held finger is released on', async () => {
    await render('/admin');
    await hold(0);
    await fire(window, pointer('pointermove', 2));
    expect(push).not.toHaveBeenCalled();
    await fire(window, pointer('pointerup', 2));
    expect(push.mock.calls).toEqual([['/admin/support']]);
  });

  it('cancels when the finger is carried away from the bar', async () => {
    await render('/admin');
    await hold(0);
    await fire(window, pointer('pointermove', 2, -CANCEL_PX - 1));
    await fire(window, pointer('pointerup', 2, -CANCEL_PX - 1));
    expect(push).not.toHaveBeenCalled();
    expect(pillAt()).toBe(0);
  });

  it('opens the rest of the menu from the last slot and leaves the highlight on this page', async () => {
    await render('/admin/reliability');
    await hold(1);
    await fire(window, pointer('pointermove', 4));
    await fire(window, pointer('pointerup', 4));
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(pillAt()).toBe(1);
  });

  it('still opens on a plain tap, from either kind of slot', async () => {
    await render('/admin');
    await fire(items()[3], new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(push.mock.calls).toEqual([['/admin/billing']]);
    await fire(items()[4], new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  it('marks a count it could not read instead of leaving it looking like none', async () => {
    await render('/admin');
    expect(items()[2].querySelector('.ops-count')!.textContent).toBe('3');
    expect(items()[3].querySelector('.ops-count')!.getAttribute('aria-label')).toContain('อ่านจำนวนไม่ได้');
  });
});
