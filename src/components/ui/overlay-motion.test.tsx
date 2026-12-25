// @vitest-environment jsdom

import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';
import { ResponsiveDialog } from './ResponsiveDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * jsdom has no animator, and without one a dialog simply closes at once, which is
 * what every other suite in the app sees. These cases supply one, so the time
 * between "closed" and "gone" exists and can be looked at.
 */
const animate = vi.fn(() => ({
  playState: 'running', onfinish: null, cancel: () => undefined, commitStyles: () => undefined, finished: Promise.resolve(),
}));

let container: HTMLDivElement;
let root: Root;
let phone = true;

beforeEach(() => {
  phone = true;
  vi.useFakeTimers();
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  window.matchMedia = ((query: string) => ({ matches: phone && query.includes('max-width: 639') })) as unknown as typeof window.matchMedia;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 400 });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  act(() => { vi.runAllTimers(); });
  container.remove();
  Reflect.deleteProperty(Element.prototype, 'animate');
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  document.documentElement.removeAttribute('data-reduce-motion');
  document.body.style.overflow = '';
  vi.useRealTimers();
});

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const backdrop = () => document.body.querySelector<HTMLElement>('[data-testid="modal-backdrop"]');
const trigger = () => container.querySelector<HTMLButtonElement>('button')!;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const escape = () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

function pointer(type: string, y: number, at: number, target: EventTarget = window) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, timeStamp: { value: 1000 + at } });
  act(() => { target.dispatchEvent(event); });
}
/** Presses the title bar, moves by `distance` over `ms`, and lets go. */
function drag(distance: number, ms: number, from: Element = dialog()!.querySelector('h2')!) {
  pointer('pointerdown', 100, 0, from);
  for (let step = 1; step <= 10; step += 1) pointer('pointermove', 100 + (distance * step) / 10, (ms * step) / 10);
  pointer('pointerup', 100 + distance, ms);
  wait(20);
}

const saves = vi.fn();
function Editor({ closeDisabled = false, refuses = false }: { closeDisabled?: boolean; refuses?: boolean }) {
  const [record, setRecord] = useState<{ name: string } | null>(null);
  return <>
    <button type="button" onClick={() => setRecord({ name: 'AAPL' })}>เปิด</button>
    <Modal
      isOpen={record !== null}
      onClose={() => { if (!refuses) setRecord(null); }}
      closeDisabled={closeDisabled}
      title={`แก้ ${record?.name}`}
      footer={record && <button type="button" data-testid="save" onClick={saves}>บันทึก {record.name}</button>}
    >
      <form onSubmit={(event) => { event.preventDefault(); saves(); }}><input aria-label="จำนวน" /></form>
    </Modal>
  </>;
}

function open(node = <Editor />) {
  act(() => root.render(node));
  act(() => trigger().focus());
  act(() => trigger().click());
  wait(20);
}

describe('closing a dialog', () => {
  it('hands focus, scroll and the page back at once, and leaves the DOM when the exit is over', () => {
    open();
    expect(document.body.style.overflow).toBe('hidden');
    escape();
    expect(document.activeElement).toBe(trigger());
    expect(document.body.style.overflow).toBe('');
    expect(dialog()).not.toBeNull();
    expect(backdrop()!.hasAttribute('inert')).toBe(true);
    wait(250);
    expect(dialog()).toBeNull();
  });

  it('keeps the title, body and footer it had although the caller cleared its record', () => {
    open();
    escape();
    expect(dialog()!.textContent).toContain('แก้ AAPL');
    expect(dialog()!.textContent).toContain('บันทึก AAPL');
    expect(dialog()!.textContent).not.toContain('undefined');
  });

  it('cannot be pressed or submitted again on its way out', () => {
    saves.mockClear();
    open();
    escape();
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="save"]')!.click());
    act(() => { dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(saves).not.toHaveBeenCalled();
  });

  it('works normally when it is opened again half-way out', () => {
    open();
    const field = () => dialog()!.querySelector('input')!;
    field().value = '12';
    escape();
    wait(60);
    act(() => trigger().click());
    wait(500);
    expect(dialog()).not.toBeNull();
    expect(backdrop()!.hasAttribute('inert')).toBe(false);
    expect(document.body.style.overflow).toBe('hidden');
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    // A new opening is a new form.
    expect(field().value).toBe('');
    saves.mockClear();
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="save"]')!.click());
    expect(saves).toHaveBeenCalledTimes(1);
    escape();
    wait(250);
    expect(dialog()).toBeNull();
  });

  it('is gone at once under reduced motion', () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    open();
    animate.mockClear();
    escape();
    expect(dialog()).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it('moves only transform and opacity', () => {
    open();
    escape();
    const properties = (animate.mock.calls as unknown as [Record<string, unknown>][]).flatMap(([frames]) => Object.keys(frames));
    expect(properties.length).toBeGreaterThan(0);
    expect(properties.filter((name) => !['transform', 'opacity', 'offset', 'easing'].includes(name))).toEqual([]);
  });

  it('gives a dialog its caller unmounts the same way out, with nothing left to find or press', async () => {
    act(() => root.render(<Modal isOpen onClose={() => undefined} title="นำเข้า">เนื้อหา</Modal>));
    act(() => root.render(<p>หน้าเดิม</p>));
    // It is put back in a microtask, before anything is painted without it.
    await act(async () => undefined);
    expect(document.body.textContent).toContain('นำเข้า');
    expect(dialog()).toBeNull();
    wait(300);
    expect(document.body.textContent).not.toContain('นำเข้า');
  });

  it('gives ResponsiveDialog the same exit', () => {
    const render = (isOpen: boolean) => act(() => root.render(
      <ResponsiveDialog isOpen={isOpen} onClose={() => undefined} title="ที่มา">เนื้อหา</ResponsiveDialog>,
    ));
    render(true);
    render(false);
    expect(dialog()).not.toBeNull();
    wait(250);
    expect(dialog()).toBeNull();
  });
});

describe('pulling a sheet down', () => {
  it('closes past a quarter of its height', () => {
    open();
    drag(140, 1000);
    wait(250);
    expect(dialog()).toBeNull();
  });

  it('closes on a quick flick, however short', () => {
    open();
    drag(50, 50);
    wait(250);
    expect(dialog()).toBeNull();
  });

  it('reads the speed up to the last movement, not up to the moment the finger lifts', () => {
    open();
    const title = dialog()!.querySelector('h2')!;
    pointer('pointerdown', 100, 0, title);
    pointer('pointermove', 125, 40);
    pointer('pointermove', 150, 80);
    pointer('pointerup', 150, 150);
    wait(400);
    expect(dialog()).toBeNull();
  });

  it('does not take a finger that stopped before lifting for a throw', () => {
    open();
    const title = dialog()!.querySelector('h2')!;
    pointer('pointerdown', 100, 0, title);
    pointer('pointermove', 125, 40);
    pointer('pointermove', 150, 80);
    pointer('pointerup', 150, 400);
    wait(400);
    expect(dialog()).not.toBeNull();
  });

  it('springs back when neither', () => {
    open();
    drag(60, 1000);
    wait(500);
    expect(dialog()).not.toBeNull();
    expect(backdrop()!.hasAttribute('inert')).toBe(false);
  });

  it('comes back when the caller refuses to close', () => {
    open(<Editor refuses />);
    animate.mockClear();
    drag(200, 1000);
    wait(100);
    expect(dialog()).not.toBeNull();
    expect(animate).toHaveBeenCalled();
  });

  it('does not move, close or answer Escape while closing is disabled', () => {
    open(<Editor closeDisabled />);
    drag(300, 100);
    expect(dialog()!.style.transform).toBe('');
    escape();
    wait(300);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector<HTMLButtonElement>('[aria-label="ปิดหน้าต่าง"]')!.disabled).toBe(true);
  });

  it('starts from the title bar only, never the body or the close button', () => {
    open();
    for (const start of ['[data-testid="modal-body"]', '[aria-label="ปิดหน้าต่าง"]']) {
      drag(300, 100, dialog()!.querySelector(start)!);
      expect(dialog()!.style.transform).toBe('');
    }
    wait(300);
    expect(dialog()).not.toBeNull();
  });

  it('is a phone gesture: a dialog on a wide screen stays where it is', () => {
    phone = false;
    open();
    drag(300, 100);
    wait(300);
    expect(dialog()).not.toBeNull();
  });
});

describe('with a keyboard on screen', () => {
  it('stands on the part of the screen that can be seen, and comes back down after', () => {
    const viewport = Object.assign(new EventTarget(), { height: 768, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    open();
    expect(backdrop()!.style.height).toBe('');
    Object.assign(viewport, { height: 420, offsetTop: 30 });
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(backdrop()!.style.height).toBe('420px');
    expect(backdrop()!.style.top).toBe('30px');
    expect(dialog()!.style.maxHeight).toBe('100%');
    Object.assign(viewport, { height: 768, offsetTop: 0 });
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(backdrop()!.style.height).toBe('');
    expect(dialog()!.style.maxHeight).toBe('');
    Reflect.deleteProperty(window, 'visualViewport');
  });

  it('notices the keyboard on a phone whose innerHeight shrinks along with the visible part', () => {
    const before = window.innerHeight;
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 844 });
    window.innerHeight = 844;
    open();
    viewport.height = 480;
    window.innerHeight = 480;
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(backdrop()!.style.height).toBe('480px');
    viewport.height = 844;
    window.innerHeight = 844;
    act(() => { viewport.dispatchEvent(new Event('resize')); });
    expect(backdrop()!.style.height).toBe('');
    window.innerHeight = before;
    Reflect.deleteProperty(window, 'visualViewport');
  });
});
