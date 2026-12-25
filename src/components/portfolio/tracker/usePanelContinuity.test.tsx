// @vitest-environment jsdom

import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePanelContinuity } from './usePanelContinuity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const animate = vi.fn(() => ({ playState: 'running', onfinish: null, cancel: () => undefined, commitStyles: () => undefined, finished: Promise.resolve() }));

let container: HTMLDivElement;
let root: Root;
let heroTop = 80;

function Screens() {
  const [open, setOpen] = useState(false);
  const { rootRef, depart, arrive } = usePanelContinuity();
  useLayoutEffect(() => { if (open) arrive('#hero'); }, [open, arrive]);
  return <main ref={rootRef}>
    {open
      ? <><section id="hero">$1,234.56</section><section id="rest">รายการ</section></>
      : <button type="button" id="card" onClick={() => { depart('#card'); setOpen(true); }}>••••</button>}
  </main>;
}

beforeEach(() => {
  heroTop = 80;
  vi.useFakeTimers();
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  Element.prototype.getBoundingClientRect = function rect() {
    return this.id === 'card' ? new DOMRect(16, 500, 358, 160) : new DOMRect(16, heroTop, 358, 400);
  };
  globalThis.DOMRect ??= class { constructor(public left: number, public top: number, public width: number, public height: number) {} get bottom() { return this.top + this.height; } } as never;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Screens />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(Element.prototype, 'animate');
  Reflect.deleteProperty(Element.prototype, 'getBoundingClientRect');
  document.documentElement.removeAttribute('data-reduce-motion');
  vi.useRealTimers();
});

const tap = () => act(() => container.querySelector<HTMLButtonElement>('#card')!.click());
const copies = () => document.querySelectorAll('body > [aria-hidden="true"]');

describe('a card that becomes the next screen\'s heading', () => {
  it('travels without ever being scaled, and leaves nothing behind', () => {
    tap();
    const frames = JSON.stringify(animate.mock.calls);
    expect(frames).toContain('translate3d(0px, 420px, 0)');
    expect(frames).not.toContain('scale');
    expect(copies()).toHaveLength(1);
    // The copy shows what the card showed: a hidden balance stays hidden.
    expect(copies()[0].textContent).toBe('••••');
    expect(copies()[0].hasAttribute('inert')).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(copies()).toHaveLength(0);
    expect(container.querySelector('#hero')!.getAttribute('style') ?? '').toBe('');
  });

  it('changes screens at once under reduced motion', () => {
    act(() => document.documentElement.setAttribute('data-reduce-motion', ''));
    act(() => root.render(<Screens key="again" />));
    tap();
    expect(container.querySelector('#hero')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    expect(copies()).toHaveLength(0);
  });

  it('does not travel to a place that is off the screen', () => {
    heroTop = 5000;
    tap();
    expect(animate).not.toHaveBeenCalled();
  });
});
