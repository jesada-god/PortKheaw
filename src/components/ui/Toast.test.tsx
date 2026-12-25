// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_DURATION_MS, TOAST_ERROR_DURATION_MS, Toaster, useToast } from './Toast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function toasts(): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-testid="toast"]')];
}

function add(toast: Parameters<ReturnType<typeof useToast.getState>['addToast']>[0]) {
  act(() => useToast.getState().addToast(toast));
}

beforeEach(() => {
  vi.useFakeTimers();
  useToast.setState({ toasts: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Toaster />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('Toaster', () => {
  it('gives two toasts raised in the same millisecond distinct ids', () => {
    vi.setSystemTime(new Date('2026-12-23T09:00:00Z'));
    add({ title: 'บันทึกแล้ว', type: 'success' });
    add({ title: 'ราคาอาจล่าช้า', type: 'info' });
    const ids = useToast.getState().toasts.map((toast) => toast.id);
    expect(new Set(ids).size).toBe(2);

    const close = toasts()[0].querySelector('button');
    act(() => close?.click());
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].textContent).toContain('ราคาอาจล่าช้า');
  });

  it('announces an error as an alert and a confirmation as a status', () => {
    add({ title: 'บันทึกไม่สำเร็จ', type: 'error' });
    add({ title: 'บันทึกแล้ว', type: 'success' });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('บันทึกไม่สำเร็จ');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('บันทึกแล้ว');
  });

  it('paints on an opaque theme surface rather than a translucent Tailwind wash', () => {
    add({ title: 'บันทึกไม่สำเร็จ', type: 'error' });
    const [toast] = toasts();
    expect(toast.className).toContain('bg-[var(--surface)]');
    expect(toast.className).not.toMatch(/bg-(red|emerald)-500/);
    expect(toast.className).not.toMatch(/#[0-9A-Fa-f]{6}/);
  });

  it('keeps an error on screen longer than a confirmation', () => {
    add({ title: 'บันทึกแล้ว', type: 'success' });
    add({ title: 'บันทึกไม่สำเร็จ', type: 'error' });
    act(() => { vi.advanceTimersByTime(TOAST_DURATION_MS); });
    expect(toasts().map((toast) => toast.dataset.toastType)).toEqual(['error']);
    act(() => { vi.advanceTimersByTime(TOAST_ERROR_DURATION_MS - TOAST_DURATION_MS); });
    expect(toasts()).toHaveLength(0);
  });
});

describe('a toast on its way out', () => {
  const animate = vi.fn(() => ({ playState: 'running', onfinish: null, cancel: () => undefined, commitStyles: () => undefined, finished: Promise.resolve() }));
  beforeEach(() => {
    animate.mockClear();
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 300 });
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate');
    Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth');
    document.documentElement.removeAttribute('data-reduce-motion');
  });

  function swipe(distance: number, ms: number) {
    const send = (type: string, x: number, at: number, target: EventTarget) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x });
      Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: 'touch' }, timeStamp: { value: 1000 + at } });
      act(() => { target.dispatchEvent(event); });
    };
    send('pointerdown', 100, 0, toasts()[0].querySelector('h4')!);
    send('pointermove', 100 + distance, ms, window);
    send('pointerup', 100 + distance, ms, window);
  }

  it('is over for the store at once, cannot be pressed, and then leaves the page', () => {
    const undo = vi.fn();
    add({ title: 'บันทึกแล้ว', type: 'success', action: { label: 'ย้อนกลับ', onClick: undo } });
    act(() => toasts()[0].querySelector<HTMLButtonElement>('button')!.click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(useToast.getState().toasts).toHaveLength(0);
    expect(toasts()[0].hasAttribute('inert')).toBe(true);
    act(() => { vi.advanceTimersByTime(200); });
    expect(toasts()).toHaveLength(0);
  });

  it('can be swiped away, and stays when the swipe is only a nudge', () => {
    add({ title: 'บันทึกแล้ว', type: 'success' });
    swipe(40, 400);
    expect(useToast.getState().toasts).toHaveLength(1);
    swipe(-140, 400);
    expect(useToast.getState().toasts).toHaveLength(0);
  });

  it('is gone at once under reduced motion', () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    add({ title: 'บันทึกแล้ว', type: 'success' });
    act(() => useToast.getState().removeToast(useToast.getState().toasts[0].id));
    expect(toasts()).toHaveLength(0);
  });
});
