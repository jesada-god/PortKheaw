import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Locks the motion foundation to the rules it was written for. Each case is a
 * regression that already happened once:
 *   - the Drawer shipped `animate-in slide-in-from-bottom` from a Tailwind
 *     plugin the project never installed, so the classes compiled to nothing;
 *   - the price flash used fixed Tailwind RGB, not the theme's direction tokens;
 *   - an animation that moves anything but transform/opacity can shift layout.
 */
const foundation = readFileSync(resolve('src/themes/foundation.css'), 'utf8');
const globals = readFileSync(resolve('app/globals.css'), 'utf8');

function keyframes(css: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of css.matchAll(/@keyframes\s+(pk-[a-z-]+)\s*\{([\s\S]*?)\n\}/g)) {
    found.set(match[1], match[2]);
  }
  return found;
}

function sourceFiles(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(resolve(directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.tsx$/.test(entry.name) && !entry.name.includes('.test.')) found.push(path);
  }
  return found;
}

describe('motion foundation', () => {
  it('publishes the duration and easing tokens', () => {
    for (const token of [
      '--duration-instant', '--duration-fast', '--duration-base', '--duration-slow',
      '--ease-standard', '--ease-enter', '--ease-exit', '--ease-spring',
    ]) {
      expect(foundation, token).toMatch(new RegExp(`${token}:`));
    }
  });

  it('animates only transform and opacity in every pk- keyframe', () => {
    const frames = keyframes(foundation);
    expect(frames.size).toBeGreaterThanOrEqual(5);
    for (const [name, body] of frames) {
      const properties = [...body.matchAll(/([a-z-]+)\s*:/g)].map(([, property]) => property);
      for (const property of properties) {
        expect(['opacity', 'transform'], `${name} animates ${property}`).toContain(property);
      }
    }
  });

  it('defines every motion class a component uses', () => {
    const used = new Set<string>();
    for (const file of sourceFiles('src')) {
      for (const [, name] of readFileSync(file, 'utf8').matchAll(/\b(motion-[a-z-]+(?:--[a-z]+)?)\b/g)) {
        used.add(name);
      }
    }
    // Tailwind's own `motion-safe:` / `motion-reduce:` variants are not ours.
    used.delete('motion-safe');
    used.delete('motion-reduce');
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) {
      expect(foundation, `.${name} is used but not defined`).toContain(`.${name}`);
    }
  });

  it('never ships entrance classes from the uninstalled tailwindcss-animate plugin', () => {
    const offenders = sourceFiles('src').filter((file) =>
      /\b(animate-in|animate-out|slide-in-from-[a-z-]+|zoom-in-\d+|fade-in-\d+)\b/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('flashes a live price in the theme direction tokens, not fixed RGB', () => {
    const flash = globals.match(/@keyframes price-flash-up[\s\S]*?@keyframes price-flash-down[\s\S]*?\n\}/)?.[0] ?? '';
    expect(flash).toContain('var(--positive)');
    expect(flash).toContain('var(--negative)');
    expect(flash).not.toMatch(/rgba?\(/);
  });

  it('keeps the global reduced-motion caps that make every animation opt-out free', () => {
    expect(globals).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration: 0\.01ms !important/);
    expect(globals).toMatch(/html\[data-reduce-motion\] \*[\s\S]*transition-duration: 0\.01ms !important/);
  });
});
