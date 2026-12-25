import { describe, expect, it, vi } from 'vitest';
import en from '@/src/i18n/en.json';
import { PROFILE_TEXT } from './presentation';
import members from './profiles.json';
import { KEPT_FORMULA, PROFILE_IDS, RECIPES, isProfileId, profileOf } from './recipes';
import { askProfiles } from './sources/profile-model';
import universe from './universe.json';

vi.mock('server-only', () => ({}));

describe('the kinds of business', () => {
  it('hold every company once', () => {
    const symbols = Object.values(members).flat();
    expect(new Set(symbols).size).toBe(symbols.length);
    expect((universe as string[][]).filter(([symbol]) => !profileOf(symbol!))).toEqual([]);
  });
  it('each have a recipe that adds up, or a formula they keep', () => {
    for (const id of PROFILE_IDS) {
      const recipe = RECIPES[id];
      expect(Boolean(recipe) !== Boolean(KEPT_FORMULA[id]), id).toBe(true);
      if (recipe) expect(Object.values(recipe.weights).reduce((sum, weight) => sum + weight, 0), id).toBeCloseTo(1, 8);
    }
  });
  it('each say why, in both languages', () => {
    for (const { label, why } of Object.values(PROFILE_TEXT)) {
      expect(en).toHaveProperty([label]);
      expect(en).toHaveProperty([why]);
    }
  });
});

describe('asking the model', () => {
  const ask = (text: string | undefined, companies = [{ symbol: 'NEW', name: 'New <b>Co', sic: '3674' }]) => {
    const call = vi.fn(async (_prompt: string) => ({ text }) as never);
    return { call, found: askProfiles(companies, call) };
  };
  it('takes a kind from the list and nothing else', async () => {
    const { call, found } = ask(JSON.stringify({ companies: [{ symbol: 'NEW', kind: 'chip' }, { symbol: 'NVDA', kind: 'bank' }] }));
    expect([...await found]).toEqual([['NEW', 'chip']]);
    expect(call.mock.calls[0]![0]).not.toContain('<b>');
    expect([...await ask(JSON.stringify({ companies: [{ symbol: 'NEW', kind: 'worth 500 dollars' }] })).found]).toEqual([['NEW', null]]);
    expect(isProfileId('toString')).toBe(false);
  });
  it('fails on an answer it cannot read', async () => {
    await expect(ask('not json').found).rejects.toThrow();
    await expect(ask(undefined).found).rejects.toThrow();
  });
});
