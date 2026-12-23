'use client';

import { useState, type ChangeEvent } from 'react';
import { FileUp } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { Field } from './FormControls';
import {
  CSV_IMPORT_CHUNK_ROWS,
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_TEMPLATE,
  CSV_IMPORT_TYPE_LABELS,
  importOrder,
  previewCsvImport,
  toTransactionInput,
  type CsvImportPreview,
  type CsvImportRow,
} from '@/src/lib/portfolio/csv-import';
import { importPortfolioTransactionsAction } from '@/app/portfolio/import-actions';
import type { PortfolioRecord } from '@/src/lib/portfolio/types';

/**
 * A stable key per row, from the row's own content. Importing the same file a
 * second time — say after fixing the one row that was refused — replays the
 * rows already written as ledger no-ops instead of doubling them.
 */
async function rowKey(portfolioId: string, row: CsvImportRow): Promise<string> {
  const text = [portfolioId, row.type, row.symbol, row.quantity, row.price, row.fee, row.amount, row.occurredAt].join('|');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  digest[6] = (digest[6] & 0x0f) | 0x50; // version 5 (name-based)
  digest[8] = (digest[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function CsvImportSheet({
  open,
  portfolios,
  defaultPortfolioId,
  timezone,
  onClose,
  onImported,
}: {
  open: boolean;
  portfolios: PortfolioRecord[];
  defaultPortfolioId: string;
  timezone: string;
  onClose: () => void;
  onImported: (count: number) => void;
}) {
  const [portfolioId, setPortfolioId] = useState(defaultPortfolioId);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const valid = preview?.rows.filter((row) => row.error === null && !row.skipped) ?? [];
  const invalid = preview?.rows.filter((row) => row.error !== null) ?? [];
  const skipped = preview?.rows.filter((row) => row.error === null && row.skipped) ?? [];

  function load(next: string, nextPortfolioId = portfolioId) {
    setText(next);
    setError('');
    setPreview(next.trim() === '' ? null : previewCsvImport({ text: next, portfolioId: nextPortfolioId, timezone }));
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > CSV_IMPORT_MAX_BYTES) {
      setError('ไฟล์ใหญ่เกิน 512 KB กรุณาแบ่งเป็นหลายไฟล์');
      return;
    }
    setFileName(file.name);
    load(await file.text());
  }

  async function runImport() {
    if (busy || valid.length === 0 || invalid.length > 0) return;
    setBusy(true);
    setError('');
    setProgress(0);
    try {
      const ordered = importOrder(valid);
      const payload = await Promise.all(ordered.map(async (row) => {
        const input = toTransactionInput(row, portfolioId, timezone, await rowKey(portfolioId, row));
        return {
          type: row.type!,
          symbol: input.symbol,
          quantity: input.quantity,
          price: input.price,
          fee: input.fee,
          amount: input.amount,
          occurredAt: input.occurredAt,
          note: input.note,
          idempotencyKey: input.idempotencyKey,
        };
      }));
      let imported = 0;
      for (let start = 0; start < payload.length; start += CSV_IMPORT_CHUNK_ROWS) {
        const chunk = payload.slice(start, start + CSV_IMPORT_CHUNK_ROWS);
        const result = await importPortfolioTransactionsAction({ portfolioId, timezone, rows: chunk });
        imported += result.imported;
        setProgress(imported);
        if (!result.ok) {
          const failed = ordered[start + result.failedIndex];
          setError(`นำเข้าแล้ว ${imported} รายการ แล้วหยุดที่แถว ${failed?.line ?? '?'}: ${result.message} — แก้แถวนั้นแล้วนำเข้าไฟล์เดิมได้เลย รายการที่เข้าแล้วจะไม่ซ้ำ`);
          if (imported > 0) onImported(imported);
          return;
        }
      }
      onImported(imported);
      onClose();
    } catch {
      setError('นำเข้าไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return <Modal isOpen={open} onClose={() => !busy && onClose()} title="นำเข้ารายการจากไฟล์ CSV">
    <div className="space-y-4 pb-2" data-testid="csv-import-sheet">
      {portfolios.length > 1 && <Field label="นำเข้าไปที่พอร์ต">
        <select
          className="form-input min-h-12"
          value={portfolioId}
          disabled={busy}
          onChange={(event) => { setPortfolioId(event.target.value); load(text, event.target.value); }}
        >
          {portfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>}

      <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-control)] border border-dashed border-[var(--border-strong)] bg-[var(--surface-elevated)] p-4 text-center text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]">
        <FileUp aria-hidden="true" size={22} className="text-[var(--accent)]" />
        <span className="font-semibold text-[var(--text)]">{fileName || 'เลือกไฟล์ .csv'}</span>
        <span className="text-xs text-[var(--text-muted)]">หรือวางข้อความด้านล่าง · สูงสุด 500 รายการ</span>
        <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={pickFile} disabled={busy} data-testid="csv-import-file" />
      </label>

      <details className="rounded-[var(--radius-control)] border border-[var(--border)] text-sm">
        <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-[var(--text-secondary)]">รูปแบบไฟล์ และวางข้อความเอง</summary>
        <div className="space-y-3 border-t border-[var(--border)] p-3">
          <p className="text-xs leading-5 text-[var(--text-muted)]">
            แถวแรกเป็นหัวตาราง ต้องมี <b>date</b> และ <b>type</b> ส่วนคอลัมน์อื่นใส่เท่าที่มี:
            symbol, quantity, price, fee, amount (หัวตารางภาษาไทยก็ได้ เช่น วันที่ ประเภท จำนวน ราคา)
            {' '}ไฟล์ประวัติคำสั่งจาก Webull และรายการเทรดจาก Interactive Brokers ใช้ได้เลยโดยไม่ต้องแก้หัวตาราง
            ประเภทที่รับ: buy/ซื้อ, sell/ขาย, deposit/ฝาก, withdraw/ถอน, dividend/ปันผล, fee/ค่าธรรมเนียม · ตัวเลขเป็น USD
          </p>
          <pre className="overflow-x-auto rounded-[var(--radius-mark)] bg-[var(--surface-hover)] p-2 text-[11px] leading-4 text-[var(--text-secondary)]">{CSV_IMPORT_TEMPLATE}</pre>
          <Button type="button" size="sm" variant="outline" onClick={() => load(CSV_IMPORT_TEMPLATE)} disabled={busy}>ลองด้วยตัวอย่าง</Button>
          <textarea
            className="form-input h-auto py-2 font-mono text-xs"
            rows={5}
            value={text}
            disabled={busy}
            placeholder="วางข้อมูล CSV ที่นี่"
            onChange={(event) => { setFileName(''); load(event.target.value); }}
            data-testid="csv-import-text"
          />
        </div>
      </details>

      {preview?.fileError && <p role="alert" className="text-sm text-[var(--warning)]">{preview.fileError}</p>}

      {preview && !preview.fileError && <div className="space-y-2" data-testid="csv-import-preview">
        <p className="text-sm font-semibold text-[var(--text)]">
          พร้อมนำเข้า {valid.length} รายการ
          {invalid.length > 0 && <span className="text-[var(--warning)]"> · มีปัญหา {invalid.length} แถว (ต้องแก้ก่อนนำเข้า)</span>}
          {skipped.length > 0 && <span className="font-normal text-[var(--text-muted)]"> · ข้าม {skipped.length} แถวที่ไม่ได้จับคู่</span>}
        </p>
        <ul className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius-control)] border border-[var(--border)] text-xs">
          {[...invalid, ...valid, ...skipped].slice(0, 100).map((row) => <li key={row.line} className="flex min-w-0 items-baseline gap-2 px-3 py-2">
            <span className="w-10 shrink-0 text-[var(--text-muted)]">#{row.line}</span>
            {row.error
              ? <span className="min-w-0 text-[var(--warning)]">{row.error}</span>
              : row.skipped
              ? <span className="min-w-0 text-[var(--text-muted)]">{row.skipped}</span>
              : <span className="min-w-0 text-[var(--text-secondary)]">
                <b className="text-[var(--text)]">{CSV_IMPORT_TYPE_LABELS[row.type!]}</b>
                {' '}{row.occurredAt.slice(0, 10)}
                {row.symbol && ` · ${row.symbol}`}
                {row.quantity && ` · ${row.quantity} หุ้น @ ${row.price}`}
                {row.amount && ` · ${row.amount}`}
              </span>}
          </li>)}
        </ul>
        {preview.rows.length > 100 && <p className="text-xs text-[var(--text-muted)]">แสดง 100 แถวแรกจาก {preview.rows.length}</p>}
      </div>}

      {busy && <p className="text-sm text-[var(--text-secondary)]" role="status">กำลังนำเข้า… {progress}/{valid.length}</p>}
      {error && <p role="alert" className="text-sm text-[var(--warning)]">{error}</p>}

      <div className="sticky bottom-0 -mx-1 flex gap-2 bg-[var(--surface)] px-1 pb-[max(.25rem,env(safe-area-inset-bottom))] pt-2">
        <Button type="button" variant="outline" className="flex-1" disabled={busy} onClick={onClose}>ยกเลิก</Button>
        <Button
          type="button"
          className="flex-1"
          disabled={busy || valid.length === 0 || invalid.length > 0}
          onClick={runImport}
          data-testid="csv-import-submit"
        >{busy ? 'กำลังนำเข้า…' : `นำเข้า ${valid.length} รายการ`}</Button>
      </div>
    </div>
  </Modal>;
}
