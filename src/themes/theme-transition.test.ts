// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fadeTheme, THEME_COLOR_TOKENS, THEME_FADE_MS } from './theme-transition';

const root = document.documentElement;

afterEach(() => {
  delete (Element.prototype as Partial<Element>).animate;
  root.removeAttribute('style');
  root.removeAttribute('data-reduce-motion');
});

describe('theme fade', () => {
  it('registers exactly the tokens it animates', () => {
    const css = readFileSync(resolve('src/themes/theme-transition.css'), 'utf8');
    expect([...css.matchAll(/@property (--[a-z-]+)/g)].map(([, name]) => name)).toEqual([...THEME_COLOR_TOKENS]);
  });

  it('never fades a colour that carries market or status meaning', () => {
    for (const token of THEME_COLOR_TOKENS) {
      expect(token).not.toMatch(/positive|negative|warning|caution|info|chart|session|plan|role|brand-green/);
    }
  });

  it('applies the palette at once and fades only what moved', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    Element.prototype.animate = animate;
    root.style.setProperty('--bg', '#ffffff');
    root.style.setProperty('--text', '#000000');
    fadeTheme(() => root.style.setProperty('--bg', '#111111'));
    expect(root.style.getPropertyValue('--bg')).toBe('#111111');
    expect(animate).toHaveBeenCalledWith(
      [{ '--bg': '#ffffff' }, { '--bg': '#111111' }],
      expect.objectContaining({ duration: THEME_FADE_MS }),
    );
    // Held only while the fade runs.
    expect(root.dataset.themeFading).toBe('');
    (animate.mock.results[0].value as Animation).onfinish?.({} as AnimationPlaybackEvent);
    expect(root.dataset.themeFading).toBeUndefined();
  });

  it('switches instantly under reduced motion', () => {
    const animate = vi.fn();
    Element.prototype.animate = animate;
    root.setAttribute('data-reduce-motion', '');
    const apply = vi.fn();
    fadeTheme(apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(animate).not.toHaveBeenCalled();
  });
});
