// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPEARANCE_CHANGE_EVENT } from '@/src/themes/ThemeProvider';
import { PREMIUM_THEMES, type ThemeId } from '@/src/themes/types';
import { BRAND_ART, dyedArtUrl, type BrandArt } from './brand-art';
import { ThemeKheaw } from './ThemeKheaw';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
/** Artwork requests, released by hand so a test controls the network. */
let pending: Array<{ src: string; release: () => void }>;
let flows: number;

const kheaw = () => container.querySelector<HTMLElement>('.theme-kheaw')!;
const layers = () => container.querySelectorAll('.theme-kheaw__layer');
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });

/** Waits for the swap to finish, however long a busy machine takes over it. */
const settledOn = (theme: ThemeId) => act(() => vi.waitFor(() => {
  expect(kheaw().dataset.shown).toBe(theme);
  expect(layers()).toHaveLength(0);
}, 4000));

function changeTheme(theme: ThemeId) {
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new CustomEvent(APPEARANCE_CHANGE_EVENT));
}

beforeEach(() => {
  pending = [];
  flows = 0;
  document.documentElement.dataset.theme = 'portkheaw';
  HTMLImageElement.prototype.decode = function decode() {
    return new Promise((done) => pending.push({ src: this.src, release: done }));
  };
  Element.prototype.animate = vi.fn(() => {
    flows += 1;
    return { finished: Promise.resolve() } as unknown as Animation;
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<ThemeKheaw art="mark" width={960} height={960} />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
  delete (Element.prototype as Partial<Element>).animate;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-reduce-motion');
});

describe('ThemeKheaw', () => {
  it('keeps the old artwork until the new one has fully loaded', async () => {
    changeTheme('orchid');
    await settle();
    expect(pending.map(({ src }) => new URL(src).pathname)).toEqual([dyedArtUrl('mark', 'orchid')]);
    expect(kheaw().dataset.shown).toBe('portkheaw');
    expect(layers()).toHaveLength(0);

    pending[0].release();
    await settledOn('orchid');
    expect(flows).toBe(1);
  });

  it('ends on the last theme when they are pressed in a burst', async () => {
    for (const theme of ['bitswap', 'dokturek', 'cosmic', 'orchid', 'cosmic'] as const) changeTheme(theme);
    for (let step = 0; step < 4; step += 1) {
      await settle();
      pending.splice(0).forEach(({ release }) => release());
    }
    await settledOn('cosmic');
    // The skipped themes never play.
    expect(flows).toBe(1);
  });

  it('swaps without the flow under reduced motion', async () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    changeTheme('bitswap');
    await settle();
    pending[0].release();
    await settledOn('bitswap');
    expect(flows).toBe(0);
  });
});

describe('themed artwork files', () => {
  const css = readFileSync(resolve('src/themes/brand-art.css'), 'utf8');

  it('ships every dyed file, and CSS and TypeScript name the same ones', () => {
    for (const art of Object.keys(BRAND_ART) as BrandArt[]) {
      expect(existsSync(resolve(`public${BRAND_ART[art]}`))).toBe(true);
      for (const theme of PREMIUM_THEMES) {
        const url = dyedArtUrl(art, theme);
        expect(existsSync(resolve(`public${url}`)), url).toBe(true);
        expect(css).toContain(`--kheaw-art-${art}: url("${url}");`);
      }
    }
  });

  it('never recolours with a filter, and never reaches the portfolio mood', () => {
    expect(css).not.toMatch(/filter:|hue-rotate/);
    for (const file of [
      'src/components/brand/KheawStage.tsx',
      'src/components/dashboard/PortfolioKheaw.tsx',
      'src/components/portfolio/PortfolioGoalMascot.tsx',
    ]) {
      expect(readFileSync(resolve(file), 'utf8')).not.toMatch(/ThemeKheaw|brand\/themed/);
    }
  });
});
