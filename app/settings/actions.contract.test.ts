import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve('app/settings/actions.ts'), 'utf8');

describe('saving the language', () => {
  it('never puts raw Thai in a redirect, which a response header rejects', () => {
    const targets = [...source.matchAll(/redirect\((.*)\);/g)].map((match) => match[1]);
    expect(targets.length).toBeGreaterThan(3);
    for (const target of targets) {
      expect(target.replace(/encodeURIComponent\('[^']*'\)/g, '')).not.toMatch(/[\u0E00-\u0E7F]/);
    }
  });

  it('remembers the language only after the account has it', () => {
    expect(source.indexOf('LANGUAGE_COOKIE, parsed')).toBeGreaterThan(source.indexOf("from('user_settings').upsert"));
  });
});
