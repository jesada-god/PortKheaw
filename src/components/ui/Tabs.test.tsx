// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from './Tabs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every tab is as wide as its name and they stand in a row, 20px apart. */
const WIDTH = 10;
const widthOf = (element: Element) => (element.textContent ?? '').length * WIDTH;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return widthOf(this); } });
  Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
    configurable: true,
    get() {
      let left = 0;
      for (let before = this.previousElementSibling; before; before = before.previousElementSibling) left += widthOf(before) + 20;
      return left;
    },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetLeft');
});

const rules = () => [...container.querySelectorAll<HTMLElement>('[data-testid="tabs-rule"]')];

describe('Tabs', () => {
  it('moves one rule to the chosen tab, by transform alone', () => {
    const show = (active: string) => act(() => root.render(<Tabs tabs={['AA', 'BBBB']} activeTab={active} onChange={() => undefined} />));
    show('AA');
    expect(rules()[0].style.transform).toBe('translateX(0px) scaleX(0.2)');
    show('BBBB');
    expect(rules()).toHaveLength(1);
    expect(rules()[0].style.transform).toBe('translateX(40px) scaleX(0.4)');
    expect(container.querySelector('[aria-current="true"]')?.textContent).toBe('BBBB');
  });

  it('keeps two strips on one page to themselves', () => {
    const show = (second: string) => act(() => root.render(<>
      <Tabs tabs={['AA', 'BBBB']} activeTab="AA" onChange={() => undefined} />
      <Tabs tabs={['AA', 'BBBB']} activeTab={second} onChange={() => undefined} />
    </>));
    show('AA');
    show('BBBB');
    expect(rules().map((rule) => rule.style.transform)).toEqual(['translateX(0px) scaleX(0.2)', 'translateX(40px) scaleX(0.4)']);
  });

  it('underlines the chosen tab by itself until the rule has been placed', () => {
    const html = renderToString(<Tabs tabs={['AA', 'BBBB']} activeTab="AA" onChange={vi.fn()} />);
    expect(html).toContain('border-[var(--accent)]');
  });

  it('scrolls a strip sideways, and only the strip, to show a chosen tab that is cut off', () => {
    const scrollTo = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => 60 });
    act(() => root.render(<Tabs tabs={['AA', 'BBBB', 'CC']} activeTab="AA" onChange={() => undefined} />));
    scrollTo.mockClear();
    act(() => root.render(<Tabs tabs={['AA', 'BBBB', 'CC']} activeTab="CC" onChange={() => undefined} />));
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    expect(scrollTo.mock.calls[0][0].left).toBeGreaterThan(0);
    Reflect.deleteProperty(Element.prototype, 'scrollTo');
    Reflect.deleteProperty(Element.prototype, 'clientWidth');
  });
});
