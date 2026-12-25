// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistActionResult, WatchlistChoices } from '@/src/lib/watchlist/types';

const actions = vi.hoisted(() => ({
  addWatchlistItemAction: vi.fn(async (): Promise<WatchlistActionResult> => ({ ok: true })),
  removeWatchlistItemAction: vi.fn(async (): Promise<WatchlistActionResult> => ({ ok: true })),
  createWatchlistAction: vi.fn(async (): Promise<WatchlistActionResult> => ({ ok: true, watchlistId: 'new' })),
}));
vi.mock('@/app/watchlist/actions', () => actions);
type Said = { title: string; type?: string; action?: { label: string; onClick: () => void } };
const toasts: Said[] = [];
vi.mock('@/src/components/ui/Toast', () => ({ useToast: () => ({ addToast: (toast: Said) => { toasts.push(toast); } }) }));
const network = vi.hoisted(() => ({ online: true }));
vi.mock('@/src/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => network.online }));

import { useWatchlistPicker } from './useWatchlistPicker';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;

function Star({ choices }: { choices: WatchlistChoices }) {
  const picker = useWatchlistPicker(choices);
  return <><button data-testid="star" onClick={() => picker.press('NVDA')}>{picker.isWatched('NVDA') ? 'on' : 'off'}</button>{picker.sheet}</>;
}
const find = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const tap = (id: string) => act(async () => { find(id)!.click(); });
const show = (choices: WatchlistChoices) => act(async () => { root.render(<Star choices={choices} />); });
const one: WatchlistChoices = { multiple: true, lists: [{ id: 'a', name: 'หลัก', symbols: [] }] };
const two: WatchlistChoices = { multiple: true, lists: [{ id: 'a', name: 'หลัก', symbols: ['NVDA'] }, { id: 'b', name: 'เทค', symbols: [] }] };

beforeEach(() => {
  toasts.length = 0; network.online = true;
  Object.values(actions).forEach((action) => action.mockClear());
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('one list', () => {
  it('adds at once without asking, then offers the other lists', async () => {
    await show(one);
    await tap('star');
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('NVDA', 'a');
    expect(find('star')!.textContent).toBe('on');
    expect(find('watchlist-picker')).toBeNull();
    await act(async () => { toasts[0]!.action!.onClick(); });
    expect(find('watchlist-picker-a')!.getAttribute('aria-checked')).toBe('true');
  });

  it('never offers other lists while they are switched off', async () => {
    await show({ ...one, multiple: false });
    await tap('star');
    expect(toasts[0]!.action).toBeUndefined();
  });

  it('writes to the default list when the lists could not be read', async () => {
    await show({ lists: [], multiple: false });
    await tap('star');
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('NVDA', undefined);
  });

  it('takes the star back when the save fails or never arrives', async () => {
    await show(one);
    actions.addWatchlistItemAction.mockResolvedValueOnce({ ok: false, code: 'database', message: 'พัง' });
    await tap('star');
    expect(find('star')!.textContent).toBe('off');
    actions.addWatchlistItemAction.mockRejectedValueOnce(new Error('network'));
    await tap('star');
    expect(find('star')!.textContent).toBe('off');
    expect(toasts.every((toast) => toast.type === 'error')).toBe(true);
  });

  it('counts a stock another tab already added as added', async () => {
    actions.addWatchlistItemAction.mockResolvedValueOnce({ ok: false, code: 'duplicate', message: 'มีแล้ว' });
    await show(one);
    await tap('star');
    expect(find('star')!.textContent).toBe('on');
  });

  it('writes nothing offline', async () => {
    network.online = false;
    await show(one);
    await tap('star');
    expect(actions.addWatchlistItemAction).not.toHaveBeenCalled();
    expect(find('star')!.textContent).toBe('off');
  });
});

describe('several lists', () => {
  it('asks which, and lets a stock be in more than one', async () => {
    await show(two);
    await tap('star');
    expect(actions.addWatchlistItemAction).not.toHaveBeenCalled();
    await tap('watchlist-picker-b');
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('NVDA', 'b');
    await tap('watchlist-picker-a');
    expect(actions.removeWatchlistItemAction).toHaveBeenCalledWith('NVDA', 'a');
    expect(find('watchlist-picker-a')!.getAttribute('aria-checked')).toBe('false');
    expect(find('star')!.textContent).toBe('on');
  });

  it('says a failed save inside the sheet', async () => {
    await show(two);
    await tap('star');
    actions.addWatchlistItemAction.mockResolvedValueOnce({ ok: false, code: 'database', message: 'พัง' });
    await tap('watchlist-picker-b');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('พัง');
    expect(find('watchlist-picker-b')!.getAttribute('aria-checked')).toBe('false');
  });

  it('makes a new list with the stock already in it', async () => {
    await show(two);
    await tap('star');
    await tap('watchlist-picker-new');
    const input = document.querySelector<HTMLInputElement>('[aria-label="ชื่อรายการใหม่"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' ปันผล ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.form!.requestSubmit(); });
    expect(actions.createWatchlistAction).toHaveBeenCalledWith('ปันผล');
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('NVDA', 'new');
    expect(find('watchlist-picker-new')!.closest('div')!.textContent).toContain('ปันผล');
  });
});
