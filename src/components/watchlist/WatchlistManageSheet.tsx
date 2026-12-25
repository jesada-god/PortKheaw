'use client';

import { useState, type FormEvent } from 'react';
import { Check, Home, Trash2 } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { WATCHLIST_NAME_MAX } from '@/src/lib/watchlist/naming';

/** Everything that changes the list itself, away from the prices. */
export function WatchlistManageSheet({ isOpen, name, itemCount, onHome, isOnlyList, onRename, onShowOnHome, onDelete, onClose }: {
  isOpen: boolean;
  name: string;
  itemCount: number;
  /** Whether the home page already shows this list. */
  onHome: boolean;
  isOnlyList: boolean;
  onRename: (name: string) => void;
  onShowOnHome: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="จัดการรายการ">
      <Body {...{ name, itemCount, onHome, isOnlyList, onRename, onShowOnHome, onDelete }} />
    </Modal>
  );
}

/** Mounted with the sheet, so a half-typed name or an open confirmation never survives it. */
function Body({ name, itemCount, onHome, isOnlyList, onRename, onShowOnHome, onDelete }: {
  name: string;
  itemCount: number;
  onHome: boolean;
  isOnlyList: boolean;
  onRename: (name: string) => void;
  onShowOnHome: () => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const [confirming, setConfirming] = useState(false);
  const row = 'flex min-h-12 w-full items-center gap-3 rounded-[var(--radius-control)] px-3 text-left text-sm font-semibold';

  function submit(event: FormEvent) {
    event.preventDefault();
    onRename(draft);
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submit}>
        <label htmlFor="watchlist-rename" className="mb-1.5 block text-xs text-[var(--text-muted)]">ชื่อรายการ</label>
        <span className="flex items-center gap-2">
          <input
            id="watchlist-rename"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={WATCHLIST_NAME_MAX}
            className="min-h-12 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] px-3 text-base text-[var(--text)]"
          />
          <Button type="submit" className="h-12" data-testid="watchlist-rename-submit">บันทึก</Button>
        </span>
      </form>

      {onHome ? (
        <p className={`${row} text-[var(--text-secondary)]`} data-testid="watchlist-on-home">
          <Check size={18} aria-hidden="true" className="text-[var(--positive)]" /> แสดงบนหน้าภาพรวมอยู่
        </p>
      ) : (
        <button type="button" onClick={onShowOnHome} data-testid="watchlist-show-on-home" className={`press ${row} text-[var(--text)] hover:bg-[var(--surface-hover)]`}>
          <Home size={18} aria-hidden="true" /> แสดงรายการนี้บนหน้าภาพรวม
        </button>
      )}

      {/* The rule is the database's. This only avoids offering a button that always fails. */}
      {isOnlyList ? (
        <p className={`${row} text-[var(--text-muted)]`} data-testid="watchlist-delete-blocked">ลบรายการสุดท้ายไม่ได้</p>
      ) : confirming ? (
        <div className="rounded-[var(--radius-control)] bg-[var(--negative-soft)] p-3.5" data-testid="watchlist-delete-confirm">
          <p className="text-sm leading-6 text-[var(--text)]">{`ลบ “${name}” พร้อมหุ้น ${itemCount} ตัวในรายการนี้ใช่ไหม การลบย้อนกลับไม่ได้`}</p>
          <div className="mt-3 flex gap-2">
            <Button variant="danger" className="h-11" onClick={onDelete} data-testid="watchlist-delete-submit">ลบรายการนี้</Button>
            <Button variant="ghost" className="h-11" onClick={() => setConfirming(false)}>ยกเลิก</Button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} data-testid="watchlist-delete-open" className={`press ${row} text-[var(--negative)] hover:bg-[var(--negative-soft)]`}>
          <Trash2 size={18} aria-hidden="true" /> ลบรายการนี้
        </button>
      )}
    </div>
  );
}
