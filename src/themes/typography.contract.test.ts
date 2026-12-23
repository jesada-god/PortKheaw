import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The brand typeface reaches the page through ONE variable, `--font-brand`,
 * set by next/font on `<body>`. Any Tailwind font utility that does not resolve
 * to it silently puts the system font back: `MainLayout` carries `font-sans` on
 * the wrapper around every page, and while `--font-sans` was Tailwind's default
 * stack the font files downloaded on every visit and were never drawn.
 */
const globals = readFileSync(resolve('app/globals.css'), 'utf8');
const layout = readFileSync(resolve('app/layout.tsx'), 'utf8');

describe('brand typography', () => {
  it('routes every Tailwind font family utility through --font-brand', () => {
    const theme = globals.match(/@theme inline \{([\s\S]*?)\n\}/)?.[1] ?? '';
    for (const token of ['--font-sans', '--font-mono']) {
      expect(theme, `${token} must start with the brand face`).toMatch(new RegExp(`${token}:\\s*var\\(--font-brand`));
    }
  });

  it('sets the body face from --font-brand', () => {
    expect(globals).toMatch(/body \{[\s\S]*?font-family: var\(--font-brand/);
  });

  it('keeps tabular figures on anything set mono for alignment', () => {
    expect(globals).toMatch(/\.font-mono \{\s*font-variant-numeric: tabular-nums;/);
  });

  it('publishes --font-brand from next/font on <body>, not on <html>', () => {
    expect(layout).toContain("variable: '--font-brand'");
    expect(layout).toMatch(/<body className=\{`\$\{plexSansThai\.variable\}/);
  });
});
