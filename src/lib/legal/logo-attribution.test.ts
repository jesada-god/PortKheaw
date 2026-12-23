import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOGO_ATTRIBUTION } from './logo-attribution';

describe('logo attribution', () => {
  it('is a plain link to logo.dev on the public attribution page', () => {
    expect(LOGO_ATTRIBUTION.href).toBe('https://logo.dev');
    const page = readFileSync(new URL('../../../app/open-source/page.tsx', import.meta.url), 'utf8');
    expect(page).toContain('<a href={LOGO_ATTRIBUTION.href} className={LINK}>');
  });
});
