// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KheawStage } from './KheawStage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt, priority: _priority, ...rest }: { src: string; alt: string; priority?: boolean }) => <img src={src} alt={alt} {...rest} />,
}));

let container: HTMLDivElement;
let root: Root;
let reduced = false;

beforeEach(() => {
  reduced = false;
  window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.requestAnimationFrame = (cb) => { cb(0); return 1; };
  window.cancelAnimationFrame = () => {};
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.documentElement.removeAttribute('data-reduce-motion');
});

function stage() {
  return container.querySelector<HTMLElement>('[data-kheaw-stage]')!;
}

function pointer(type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  act(() => { stage().dispatchEvent(event); });
}

describe('KheawStage', () => {
  it('is decorative: hidden from assistive tech, no focus stop, empty alt', () => {
    act(() => root.render(<KheawStage />));
    expect(stage().getAttribute('aria-hidden')).toBe('true');
    expect(stage().querySelector('img')?.getAttribute('alt')).toBe('');
    expect(stage().querySelector('a, button, [tabindex]')).toBeNull();
  });

  it('tilts toward a mouse and springs home on leave', () => {
    act(() => root.render(<KheawStage size={100} />));
    stage().getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} });
    pointer('pointerover', 50, 50);
    expect(stage().hasAttribute('data-tilting')).toBe(true);
    pointer('pointermove', 100, 0);
    expect(stage().style.getPropertyValue('--kheaw-px')).toBe('1.000');
    expect(stage().style.getPropertyValue('--kheaw-py')).toBe('-1.000');
    pointer('pointerout', 200, 200);
    expect(stage().hasAttribute('data-tilting')).toBe(false);
    expect(stage().style.getPropertyValue('--kheaw-px')).toBe('0.000');
  });

  it('does not tilt when the reader asked for reduced motion', () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    act(() => root.render(<KheawStage />));
    pointer('pointerover', 10, 10);
    expect(stage().hasAttribute('data-tilting')).toBe(false);
  });

  it('draws no sheen and takes no pointer when not interactive', () => {
    act(() => root.render(<KheawStage interactive={false} />));
    expect(stage().querySelector('.kheaw-stage__sheen')).toBeNull();
    pointer('pointerover', 10, 10);
    expect(stage().hasAttribute('data-tilting')).toBe(false);
  });

  it('animates only transform and opacity in its keyframes', () => {
    const css = readFileSync(resolve('app/globals.css'), 'utf8');
    for (const name of ['kheaw-stage-breathe', 'kheaw-stage-shadow']) {
      const body = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      expect(body.length, name).toBeGreaterThan(0);
      const properties = [...body.matchAll(/([a-z-]+)\s*:/g)].map(([, p]) => p);
      for (const property of properties) expect(['transform', 'opacity']).toContain(property);
    }
  });
});
