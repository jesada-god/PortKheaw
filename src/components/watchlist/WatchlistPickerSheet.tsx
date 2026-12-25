'use client';

import { useState, type FormEvent } from 'react';
import { Check, Plus } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { WATCHLIST_NAME_MAX } from '@/src/lib/watchlist/naming';
import type { WatchlistMembership } from '@/src/lib/watchlist/types';

/**
 * Which lists a stock is in. A tap on a list saves at once, so a stock can go into
 * one list or several without a separate save step.
 *
 * Problems are said here and not in a toast, which would sit behind the sheet.
 */
export function WatchlistPickerSheet({ symbol, lists, error, isBusy, onToggle, onCreate, onClose }: {
  symbol: string | null;
  lists: readonly WatchlistMembership[];
  error: string | null;
  isBusy: (listId: string) => boolean;
  onToggle: (list: WatchlistMembership) => void;
  /** Makes the list and puts the stock in it. Resolves to whether it worked. */
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  return (
    <Modal
      isOpen={symbol !== null}
      onClose={onClose}
      title={`เลือกรายการให้ ${symbol ?? ''}`}
      footer={<Button className="h-12 w-full" onClick={onClose} data-testid="watchlist-picker-done">เสร็จแล้ว</Button>}
    >
      <div className="space-y-3" data-testid="watchlist-picker">
        <p className="text-xs leading-5 text-[var(--text-muted)]">แตะเพื่อเพิ่มหรือเอาออก เลือกได้มากกว่าหนึ่งรายการ</p>
        <ul className="space-y-2">
          {lists.map((list) => {
            const checked = symbol !== null && list.symbols.includes(symbol);
            return (
              <li key={list.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={isBusy(list.id)}
                  onClick={() => onToggle(list)}
                  data-testid={`watchlist-picker-${list.id}`}
                  className={`press flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-control)] border px-3.5 text-left ${
                    checked ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-mark)] border ${
                      checked ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]' : 'border-[var(--border-strong)]'
                    }`}
                  >
                    {checked && <Check size={16} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text)]" data-en={list.name}>{list.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-[var(--text-muted)]">{`${list.symbols.length} ตัว`}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <NewList onCreate={onCreate} />
        {error && <p role="alert" className="text-sm leading-6 text-[var(--negative)]">{error}</p>}
      </div>
    </Modal>
  );
}

function NewList({ onCreate }: { onCreate: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const created = await onCreate(name);
    setSaving(false);
    if (created) { setName(''); setOpen(false); }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="watchlist-picker-new"
        className="press flex min-h-12 w-full items-center gap-3 rounded-[var(--radius-control)] border border-dashed border-[var(--border-strong)] px-3.5 text-sm font-semibold text-[var(--accent)]"
      >
        <Plus size={18} aria-hidden="true" /> สร้างรายการใหม่
      </button>
    );
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="flex items-center gap-2">
      <input
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={WATCHLIST_NAME_MAX}
        aria-label="ชื่อรายการใหม่"
        placeholder="เช่น หุ้นเทคโนโลยี"
        className="min-h-12 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] px-3 text-base text-[var(--text)]"
      />
      <Button type="submit" className="h-12" isLoading={saving} data-testid="watchlist-picker-create">สร้างและเพิ่ม</Button>
    </form>
  );
}
