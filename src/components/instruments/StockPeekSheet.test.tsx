// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installNavigation } from '@/src/lib/navigation/history';

vi.mock('./InstrumentLogo', () => ({ InstrumentLogo: ({ symbol }: { symbol: string }) => <span>{symbol}</span> }));

const { StockPeekSheet, opensPeek } = await import('./StockPeekSheet');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let phone = true;

/** A list row as Home builds it: a real link that opens the sheet when it may. */
function Row() {
  const [open, setOpen] = useState(false);
  return <>
    <a href="#stock" onClick={(event) => { if (opensPeek(event)) { event.preventDefault(); setOpen(true); } }}>AAPL</a>
    <StockPeekSheet
      stock={open ? { symbol: 'AAPL', companyName: 'Apple Inc.', logoUrl: null, price: '210.50', change: '+1.01%' } : null}
      onClose={() => setOpen(false)}
    />
  </>;
}

const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
/** Clicks the link and says whether the browser was left to follow it. */
function click(init: MouseEventInit = {}) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  act(() => { container.querySelector('a')!.dispatchEvent(event); });
  return !event.defaultPrevented;
}

beforeEach(() => {
  phone = true;
  window.matchMedia = ((query: string) => ({ matches: phone && query.includes('767') })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Row />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('a stock link that previews on a phone', () => {
  it('opens the sheet on a plain tap, without a request', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(click()).toBe(false);
    expect(sheet()!.textContent).toContain('Apple Inc.');
    expect(sheet()!.textContent).toContain('210.50');
    expect(sheet()!.querySelector('a')!.getAttribute('href')).toBe('/stock/AAPL');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each([
    ['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }], ['Shift', { shiftKey: true }], ['Alt', { altKey: true }],
    ['the middle button', { button: 1 }],
  ])('stays the browser\'s link with %s', (_, init) => {
    expect(click(init)).toBe(true);
    expect(sheet()).toBeNull();
  });

  it('stays a link on a wide screen', () => {
    phone = false;
    expect(click()).toBe(true);
    expect(sheet()).toBeNull();
  });
});

it('closes on Back, and stays on the page', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 130); }); });
  window.history.pushState(null, '', '/elsewhere');
  window.history.pushState(null, '', '/watchlist');
  const uninstall = installNavigation();
  // The router's own first write, which is what marks the entry as this page's.
  window.history.replaceState({}, '', '/watchlist');
  click();
  await settle();
  expect(sheet()).not.toBeNull();
  window.history.back();
  await settle();
  expect(sheet()).toBeNull();
  expect(window.location.pathname).toBe('/watchlist');
  uninstall();
  vi.unstubAllGlobals();
});
