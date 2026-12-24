import { describe, expect, it } from 'vitest';
import { parentPath } from './hierarchy';
import { entryIndex, planNavigation, stepsToHome, type NavEntry } from './plan';

const at = (trail: string[], layers = 0): NavEntry => ({ key: 'now', layers, trail });
const plan = (entry: NavEntry, kind: 'push' | 'replace', path: string) => {
  const result = planNavigation(entry, kind, path, () => 'new');
  return { go: result.go, method: result.method, trail: result.entry.trail };
};

describe('tabs', () => {
  it('pushes from Home, then replaces between the others', () => {
    expect(plan(at(['/']), 'push', '/watchlist')).toEqual({ go: 0, method: 'push', trail: ['/', '/watchlist'] });
    expect(plan(at(['/', '/watchlist']), 'push', '/portfolio')).toEqual({ go: 0, method: 'replace', trail: ['/', '/portfolio'] });
  });

  it('returns to the Home already underneath instead of adding one', () => {
    expect(plan(at(['/', '/watchlist']), 'push', '/').trail).toEqual(['/']);
    expect(stepsToHome(at(['/', '/news/1', '/stock/A'], 1))).toBe(-3);
    expect(stepsToHome(at(['/']))).toBe(0);
  });

  it('replaces when Home was never opened, so Back still leaves the app', () => {
    expect(plan(at(['/portfolio']), 'push', '/')).toEqual({ go: 0, method: 'replace', trail: ['/'] });
    expect(plan(at(['/portfolio']), 'push', '/tools')).toEqual({ go: 0, method: 'replace', trail: ['/tools'] });
    expect(plan(at(['/stock/A', '/news/1']), 'push', '/search')).toEqual({ go: -1, method: 'replace', trail: ['/search'] });
  });

  it('puts a tab opened from a deep page directly on Home', () => {
    expect(plan(at(['/', '/news/1', '/stock/A']), 'push', '/portfolio'))
      .toEqual({ go: -2, method: 'push', trail: ['/', '/portfolio'] });
  });
});

describe('detail pages', () => {
  it('pushes, including the same kind of page twice', () => {
    expect(plan(at(['/', '/news/1']), 'push', '/stock/A').method).toBe('push');
    expect(plan(at(['/', '/stock/A']), 'push', '/stock/B').trail).toEqual(['/', '/stock/A', '/stock/B']);
  });

  it('treats the same pathname as the same page: filters, ranges, a second tap', () => {
    const entry = at(['/', '/market-events']);
    expect(planNavigation(entry, 'push', '/market-events', () => 'new')).toEqual({ go: 0, method: 'replace', entry });
  });

  it('takes over the entry of a popup the link was in', () => {
    expect(plan(at(['/', '/stock/A'], 1), 'push', '/tools/what-if'))
      .toEqual({ go: 0, method: 'replace', trail: ['/', '/stock/A', '/tools/what-if'] });
    expect(plan(at(['/', '/stock/A'], 2), 'push', '/tools/what-if'))
      .toEqual({ go: -2, method: 'push', trail: ['/', '/stock/A', '/tools/what-if'] });
    expect(entryIndex(at(['/', '/stock/A'], 2))).toBe(3);
  });
});

describe('signing in and out', () => {
  it('drops every sign-in page once signed in', () => {
    expect(plan(at(['/stock/A', '/auth/welcome', '/auth/sign-in']), 'replace', '/settings').trail).toEqual(['/stock/A', '/settings']);
    expect(plan(at(['/', '/auth/sign-in']), 'replace', '/').trail).toEqual(['/']);
    expect(plan(at(['/auth/sign-in']), 'replace', '/portfolio')).toEqual({ go: 0, method: 'replace', trail: ['/portfolio'] });
  });

  it('does not leave the page it returns to in history twice', () => {
    expect(plan(at(['/stock/A', '/auth/sign-in']), 'replace', '/stock/A').trail).toEqual(['/stock/A']);
  });

  it('returns to the form already open rather than opening a second', () => {
    expect(plan(at(['/auth/sign-in', '/auth/forgot-password']), 'push', '/auth/sign-in').trail).toEqual(['/auth/sign-in']);
  });

  it('replaces the page that was signed out of', () => {
    expect(plan(at(['/', '/profile']), 'replace', '/auth/sign-in').trail).toEqual(['/', '/auth/sign-in']);
  });
});

describe('parent pages', () => {
  it.each([
    ['/stock/AAPL', '/search'], ['/news/1', '/'], ['/industry/chips', '/'], ['/market-events', '/'],
    ['/tools/what-if', '/tools'], ['/portfolio/transactions', '/portfolio'], ['/alerts', '/settings'],
    ['/settings', '/'], ['/settings/subscription', '/settings'], ['/settings/refunds', '/settings/subscription'],
    ['/settings/refunds/1', '/settings/refunds'], ['/support/tickets/1', '/support'],
    ['/admin', '/'], ['/admin/billing', '/admin'], ['/admin/refunds/1', '/admin/refunds'],
  ])('%s -> %s', (path, parent) => expect(parentPath(path)).toBe(parent));
});
