// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/tools/what-if',
}));
vi.mock('@/src/components/layout/Header', () => ({ default: ({ title }: { title: string }) => <header>{title}</header> }));
vi.mock('@/src/lib/market-data/fx/client', () => ({ fetchFxRate: () => Promise.resolve({ quote: null }) }));

import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { sendUnsaved, setAccountSignedIn } from '@/src/lib/account-state/client';
import { adoptDraft, DRAFT_STORAGE_KEY } from '@/src/lib/options-simulator/draft';
import { addCalendarDays } from '@/src/lib/options-simulator/calendar-date';
import SimulatorWorkspace, { seedWorkspace, withCalendarDates } from './SimulatorWorkspace';

const today = new Date().toISOString().slice(0, 10);
const draft = (symbol: string) => {
  const base = withCalendarDates(seedWorkspace('what-if'), today);
  return {
    ...base, symbol, companyName: symbol, underlyingPrice: 100,
    legs: [{ ...base.legs[0], strike: 105, expiration: addCalendarDays(today, 40), impliedVolatility: 0.3, entryPremium: 2.5 }],
    scenarios: [{ ...base.scenarios[0], targetPrice: 110 }],
  };
};

let root: Root;
let host: HTMLElement;
const sent = () => vi.mocked(fetch).mock.calls.filter(([url, init]) => url === '/api/account-state' && init?.method === 'PUT')
  .map(([, init]) => (JSON.parse(String(init!.body)) as { items: { value: { symbol: string } | null }[] }).items[0].value);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url === '/api/account-state' ? Response.json({}) : new Response('{}', { status: 401 }))));
  localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft('TSLA')));
  setAccountSignedIn(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<EntitlementProvider tier="elite" authenticated trialOffer="used"><SimulatorWorkspace initialType="what-if" /></EntitlementProvider>); });
  await wait(50);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setAccountSignedIn(false);
  vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); localStorage.clear();
});

it('restores its own draft without sending it, then shows the one another device left', async () => {
  expect(host.textContent).toContain('TSLA');
  await wait(5_000);
  await sendUnsaved();
  expect(sent()).toEqual([]);

  await act(async () => { adoptDraft(draft('NVDA')); });
  await wait(5_000);
  expect(host.textContent).toContain('NVDA');
  expect(host.textContent).not.toContain('TSLA');
  expect(sent()).toEqual([]);
});

it('sends a change, and never replaces work the account has not received', async () => {
  await wait(1_000);
  const input = [...host.querySelectorAll<HTMLInputElement>('input')].find((item) => item.type !== 'range' && !item.disabled && item.type !== 'checkbox');
  expect(input).toBeDefined();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, input!.type === 'date' ? addCalendarDays(today, 9) : '123');
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    input!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await act(async () => { adoptDraft(draft('NVDA')); });
  expect(host.textContent).toContain('TSLA');
  await wait(5_000);
  await sendUnsaved();
  expect(sent().map((value) => value?.symbol)).toEqual(['TSLA']);
});
