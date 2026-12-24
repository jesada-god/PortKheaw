// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitNavigation, goBack, installNavigation, openLayer, returnToHome } from './history';

/** The router's half of the contract: it writes history, and follows the pops it is shown. */
const seen: string[] = [];
const router = {
  push: (href: string) => { window.history.pushState({ __NA: true }, '', href); commitNavigation(null); },
  replace: (href: string) => { window.history.replaceState({ __NA: true }, '', href); commitNavigation(null); },
};
const onPop = () => { seen.push(window.location.pathname); commitNavigation(null); };
const settle = () => new Promise((resolve) => { setTimeout(resolve, 130); });
const path = () => window.location.pathname;
const tap = () => window.dispatchEvent(new Event('click'));
let uninstall: () => void;

/** The browser's own button: exactly one entry. */
async function browserBack() { window.history.back(); await settle(); }

async function start(...paths: string[]) {
  // A site visited earlier in this tab: `history.length` counts it, the app must not.
  window.history.pushState(null, '', '/elsewhere');
  window.history.pushState(null, '', paths[0]);
  uninstall = installNavigation();
  window.addEventListener('popstate', onPop);
  router.replace(paths[0]);
  for (const next of paths.slice(1)) { router.push(next); await settle(); }
  tap();
}

beforeEach(() => { seen.length = 0; vi.stubGlobal('scrollTo', vi.fn()); });
afterEach(async () => {
  await settle();
  uninstall();
  window.removeEventListener('popstate', onPop);
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('pages', () => {
  it('goes Home from the last of several tabs', async () => {
    await start('/', '/watchlist', '/portfolio', '/tools');
    await browserBack();
    expect(path()).toBe('/');
  });

  it('leaves the app from a tab that was opened directly', async () => {
    await start('/portfolio', '/tools');
    await browserBack();
    expect(path()).toBe('/elsewhere');
  });

  it('steps through the pages that were opened, one at a time', async () => {
    await start('/', '/news/1', '/stock/A');
    await browserBack();
    expect(path()).toBe('/news/1');
    goBack(router);
    await settle();
    expect(path()).toBe('/');
  });

  it('counts a double tap on the arrow, or on Home, as one', async () => {
    await start('/', '/news/1', '/stock/A');
    goBack(router); goBack(router);
    await settle();
    expect(path()).toBe('/news/1');
    expect(returnToHome('/')).toBe(true);
    expect(returnToHome('/')).toBe(true);
    await settle();
    expect(path()).toBe('/');
  });

  it('uses the parent page when nothing in the app came before', async () => {
    await start('/stock/A');
    goBack(router);
    await settle();
    expect(path()).toBe('/search');
  });

  it('still knows the page before after a refresh', async () => {
    await start('/', '/watchlist', '/stock/A');
    uninstall();
    uninstall = installNavigation();
    goBack(router);
    await settle();
    expect(path()).toBe('/watchlist');
  });

  it('adds nothing for filters on the same page', async () => {
    await start('/', '/market-events');
    for (const month of ['01', '02', '03']) router.push(`/market-events?m=2026-${month}`);
    await browserBack();
    expect(path()).toBe('/');
  });

  it('does not return to sign-in after signing in', async () => {
    await start('/stock/A', '/auth/sign-in', '/auth/forgot-password');
    router.replace('/settings');
    await settle();
    expect(path()).toBe('/settings');
    await browserBack();
    expect(path()).toBe('/stock/A');
  });
});

describe('popups', () => {
  /** A popup as `useBackLayer` drives it. */
  function popup() {
    const state = { open: true };
    const remove = openLayer(() => { state.open = false; remove(); });
    return { state, close: () => { state.open = false; remove(); } };
  }

  it('closes on Back and stays on the page, without telling the router', async () => {
    await start('/', '/stock/A');
    const { state } = popup();
    await settle();
    await browserBack();
    expect(state.open).toBe(false);
    expect(path()).toBe('/stock/A');
    expect(seen).toEqual([]);
    await browserBack();
    expect(path()).toBe('/');
  });

  it('leaves nothing behind when closed any other way', async () => {
    await start('/', '/stock/A');
    const { close } = popup();
    await settle();
    close();
    await settle();
    expect(seen).toEqual([]);
    await browserBack();
    expect(path()).toBe('/');
  });

  it('closes only the top one of two', async () => {
    await start('/', '/stock/A');
    const below = popup();
    await settle();
    const above = popup();
    await settle();
    await browserBack();
    expect([below.state.open, above.state.open]).toEqual([true, false]);
    await browserBack();
    expect(below.state.open).toBe(false);
    expect(path()).toBe('/stock/A');
  });

  it('swaps one dialog for another without a step in between', async () => {
    await start('/', '/stock/A');
    const first = popup();
    await settle();
    first.close();
    const second = popup();
    await settle();
    await browserBack();
    expect(second.state.open).toBe(false);
    expect(path()).toBe('/stock/A');
  });

  it.each([['still open', false], ['closed first', true]])('returns to the page after a link inside it (%s)', async (_, closeFirst) => {
    await start('/', '/stock/A');
    const { close } = popup();
    await settle();
    if (closeFirst) close();
    router.push('/tools/what-if');
    if (!closeFirst) close();
    await settle();
    expect(path()).toBe('/tools/what-if');
    await browserBack();
    expect(path()).toBe('/stock/A');
    await browserBack();
    expect(path()).toBe('/');
  });

  it('keeps a filter changed while the popup was open', async () => {
    await start('/', '/stock/A');
    const { close } = popup();
    await settle();
    router.replace('/stock/A?range=1y');
    close();
    await settle();
    expect(window.location.search).toBe('?range=1y');
  });

  it('gives its entry back to one that refuses to close', async () => {
    await start('/', '/stock/A');
    let attempts = 0;
    const remove = openLayer(() => { attempts += 1; });
    await settle();
    await browserBack();
    await browserBack();
    expect(attempts).toBe(2);
    expect(path()).toBe('/stock/A');
    remove();
  });

  it('steps past the entry of a popup that a refresh closed', async () => {
    await start('/', '/stock/A');
    const { close } = popup();
    await settle();
    uninstall();
    close();
    uninstall = installNavigation();
    commitNavigation(null);
    await settle();
    await browserBack();
    expect(path()).toBe('/');
  });
});
