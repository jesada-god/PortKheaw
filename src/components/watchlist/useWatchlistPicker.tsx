'use client';

import { useState } from 'react';
import { addWatchlistItemAction, createWatchlistAction, removeWatchlistItemAction } from '@/app/watchlist/actions';
import { rememberInstrumentLogo } from '@/src/components/instruments/InstrumentLogoProvider';
import { useToast } from '@/src/components/ui/Toast';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus';
import { checkWatchlistName } from '@/src/lib/watchlist/naming';
import type { WatchlistChoices, WatchlistMembership } from '@/src/lib/watchlist/types';
import { WatchlistPickerSheet } from './WatchlistPickerSheet';

const OFFLINE = 'แก้ไขรายการติดตามไม่ได้ขณะออฟไลน์';
const FAILED = 'บันทึกรายการติดตามไม่สำเร็จ กรุณาลองอีกครั้ง';

/** With no list to name, a write without an id goes to the account's default list. */
const listsOf = ({ lists }: WatchlistChoices): WatchlistMembership[] => (
  lists.length > 0 ? lists : [{ id: '', name: '', symbols: [] }]
);

/**
 * Following a stock, from any screen that has a star or a plus.
 *
 * One list: a press adds or removes straight away. Several: a press opens the sheet
 * that asks which. Every change shows at once and is put back if it was not saved.
 */
export function useWatchlistPicker(choices: WatchlistChoices) {
  const { addToast } = useToast();
  const isOnline = useOnlineStatus();
  const [source, setSource] = useState(choices);
  const [lists, setLists] = useState(() => listsOf(choices));
  const [picking, setPicking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // The server's answer after a save, or after a refresh, is the newer truth.
  if (source !== choices) {
    setSource(choices);
    setLists(listsOf(choices));
  }

  function place(listId: string, symbol: string, inside: boolean) {
    setLists((current) => current.map((list) => {
      if (list.id !== listId) return list;
      const others = list.symbols.filter((item) => item !== symbol);
      return { ...list, symbols: inside ? [...others, symbol] : others };
    }));
  }

  /** Resolves to what went wrong, or null once saved. */
  async function write(listId: string, symbol: string, add: boolean): Promise<string | null> {
    if (!isOnline) return OFFLINE;
    const key = `${listId}:${symbol}`;
    setBusy((current) => new Set(current).add(key));
    place(listId, symbol, add);
    try {
      const result = await (add ? addWatchlistItemAction : removeWatchlistItemAction)(symbol, listId || undefined);
      if (result.ok) {
        if (add) rememberInstrumentLogo(symbol, result.logoUrl);
        return null;
      }
      // Another tab got there first: the list already is what was asked for.
      if (result.code === (add ? 'duplicate' : 'not-found')) return null;
      place(listId, symbol, !add);
      return result.message;
    } catch {
      place(listId, symbol, !add);
      return FAILED;
    } finally {
      setBusy((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  function choose(symbol: string) {
    setError(null);
    setPicking(symbol);
  }

  /** Add to one known list, saying so, with a way on to the others. */
  async function add(listId: string, symbol: string): Promise<boolean> {
    const problem = await write(listId, symbol, true);
    addToast(problem ? { title: 'เพิ่มไม่สำเร็จ', message: problem, type: 'error' } : {
      title: `เพิ่ม ${symbol} เข้ารายการติดตามแล้ว`,
      type: 'success',
      action: choices.multiple ? { label: 'เลือกรายการ', onClick: () => choose(symbol) } : undefined,
    });
    return problem === null;
  }

  /** Remove from one known list, with a way back. `onRestored` runs if the reader takes it. */
  async function remove(listId: string, symbol: string, onRestored?: () => void): Promise<void> {
    const problem = await write(listId, symbol, false);
    addToast(problem ? { title: 'ลบไม่สำเร็จ', message: problem, type: 'error' } : {
      title: `นำ ${symbol} ออกจากรายการติดตามแล้ว`,
      type: 'success',
      action: {
        label: 'ย้อนกลับ',
        onClick: () => void write(listId, symbol, true).then((failed) => {
          if (failed) addToast({ title: 'เพิ่มไม่สำเร็จ', message: failed, type: 'error' });
          else onRestored?.();
        }),
      },
    });
  }

  function press(symbol: string) {
    if (!isOnline) { addToast({ title: OFFLINE, type: 'error' }); return; }
    if (lists.length > 1) { choose(symbol); return; }
    const only = lists[0]!;
    void (only.symbols.includes(symbol) ? remove(only.id, symbol) : add(only.id, symbol));
  }

  async function createWith(name: string): Promise<boolean> {
    if (picking === null) return false;
    const checked = checkWatchlistName(name);
    if (!checked.ok) { setError(checked.message); return false; }
    if (!isOnline) { setError(OFFLINE); return false; }
    setError(null);
    const created = await createWatchlistAction(checked.normalized).catch(() => null);
    if (!created?.ok || !created.watchlistId) {
      setError(created && !created.ok ? created.message : FAILED);
      return false;
    }
    const id = created.watchlistId;
    setLists((current) => (current.some((list) => list.id === id)
      ? current
      : [...current, { id, name: checked.normalized, symbols: [] }]));
    setError(await write(id, picking, true));
    return true;
  }

  return {
    lists,
    isWatched: (symbol: string) => lists.some((list) => list.symbols.includes(symbol)),
    isPending: (symbol: string) => [...busy].some((key) => key.endsWith(`:${symbol}`)),
    press,
    choose,
    add,
    remove,
    sheet: (
      <WatchlistPickerSheet
        symbol={picking}
        lists={lists}
        error={error}
        isBusy={(listId) => busy.has(`${listId}:${picking}`)}
        onToggle={(list) => {
          if (picking === null) return;
          setError(null);
          void write(list.id, picking, !list.symbols.includes(picking)).then(setError);
        }}
        onCreate={createWith}
        onClose={() => setPicking(null)}
      />
    ),
  };
}
