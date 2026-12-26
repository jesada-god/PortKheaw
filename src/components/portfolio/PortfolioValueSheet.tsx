'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, ChevronDown, Info } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { DecimalInput, Field } from './FormControls';
import {
  planPortfolioCashChange,
  RECONCILIATION_NOTE_PRESETS,
  type PortfolioCashMode,
  type PortfolioReconciliationResult,
} from '@/src/lib/portfolio/reconciliation';
import { formatPortfolioMoney } from '@/src/lib/portfolio/presentation';
import {
  currentDateTimeLocal,
  maximumTransactionDateTimeLocal,
  validateTransactionDateTime,
} from '@/src/lib/portfolio/transaction-datetime';
import { fixed, fixedDivide, fixedMultiply, fixedToNumber } from '@/src/lib/money/fixed';
import type { PortfolioRecord, PortfolioSummary } from '@/src/lib/portfolio/types';
import type { SupportedCurrency } from '@/src/lib/market-data/fx/types';

export interface PortfolioValueSubmission {
  portfolioId: string;
  /** The new total for `target`; the amount to deposit or withdraw otherwise. In `currency`. */
  targetValue: number;
  mode?: PortfolioCashMode;
  currency: SupportedCurrency;
  occurredAt: string;
  timezone: string;
  note: string;
  idempotencyKey: string;
}

const MODES: { key: PortfolioCashMode; label: string }[] = [
  { key: 'deposit', label: 'เติมเงิน' },
  { key: 'withdrawal', label: 'ถอนเงิน' },
  { key: 'target', label: 'ตั้งยอดใหม่' },
];

/** Quick amounts, in the currency on screen. Each tap adds to what is typed. */
const QUICK_AMOUNTS: Record<SupportedCurrency, number[]> = {
  USD: [100, 500, 1_000, 5_000],
  THB: [1_000, 5_000, 10_000, 50_000],
};

/** Rounds toward zero at two places, so "ถอนทั้งหมด" can never ask for a cent more than there is. */
function floor2(value: number) {
  return (Math.floor(value * 100 + 1e-6) / 100).toFixed(2);
}

/**
 * "ปรับยอดพอร์ต": change how much money is in a portfolio, any time.
 *
 * Three ways to say it, because people think about money three ways: put some
 * in, take some out, or "my broker says the total is X". All three end as one
 * ordinary deposit or withdrawal in the ledger, planned by the same function
 * the server re-runs before it writes; the server's answer is the one that
 * counts. Holdings, quantities and cost basis never change here.
 */
export function PortfolioValueSheet({
  open,
  portfolios,
  summaries,
  defaultPortfolioId,
  initialMode = 'target',
  currency,
  usdThbRate,
  timezone,
  pending,
  isOnline,
  error,
  idempotencyKey,
  onClose,
  onSubmit,
}: {
  open: boolean;
  portfolios: PortfolioRecord[];
  summaries: Record<string, PortfolioSummary>;
  defaultPortfolioId: string;
  /** Which of the three the sheet opens on; the parent remounts it on every opening. */
  initialMode?: PortfolioCashMode;
  currency: SupportedCurrency;
  usdThbRate: string | null;
  timezone: string;
  pending: boolean;
  isOnline: boolean;
  error: string;
  /**
   * Stable for as long as this sheet is open. Resubmitting the same key is a
   * no-op in the ledger, which is what makes a double tap harmless; the parent
   * mints a new one — and remounts this sheet — on every opening.
   */
  idempotencyKey: string;
  onClose: () => void;
  onSubmit: (submission: PortfolioValueSubmission) => void;
}) {
  const [portfolioId, setPortfolioId] = useState(defaultPortfolioId);
  const [mode, setMode] = useState<PortfolioCashMode>(initialMode);
  const [value, setValue] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => currentDateTimeLocal(timezone));
  const [note, setNote] = useState('');
  const [dateError, setDateError] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  const portfolio = portfolios.find((item) => item.id === portfolioId) ?? portfolios[0];
  const summary = portfolio ? summaries[portfolio.id] : undefined;
  const money = (amount: number | null) => amount === null
    ? '—'
    : formatPortfolioMoney(amount, currency, usdThbRate, true);
  /** A USD figure in the currency on screen, as a plain number for the input. */
  const displayAmount = (usd: number) => currency === 'USD' || !usdThbRate
    ? usd
    : fixedToNumber(fixedMultiply(fixed(usd), fixed(usdThbRate)));

  const valueUsd = useMemo(() => {
    const parsed = Number(value);
    if (value.trim() === '' || !Number.isFinite(parsed)) return null;
    if (currency === 'USD') return parsed;
    if (!usdThbRate) return null;
    return fixedToNumber(fixedDivide(fixed(parsed), fixed(usdThbRate)));
  }, [currency, value, usdThbRate]);

  const preview: PortfolioReconciliationResult | null = summary && valueUsd !== null
    ? planPortfolioCashChange({
      mode,
      value: valueUsd,
      currentTotalUsd: summary.totalValue,
      cashBalanceUsd: summary.cashBalance,
    })
    : null;

  function addQuick(amount: number) {
    // Functional, so two quick taps add twice rather than both reading the same value.
    setValue((typed) => {
      const current = Number(typed);
      return String((Number.isFinite(current) ? current : 0) + amount);
    });
  }

  function chooseMode(next: PortfolioCashMode) {
    setMode(next);
    setValue('');
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !isOnline || !portfolio || valueUsd === null || !preview?.ok) return;
    const dateTime = validateTransactionDateTime(occurredAt, timezone);
    if (!dateTime.ok) {
      setDateError(dateTime.message);
      setMoreOpen(true);
      return;
    }
    setDateError('');
    onSubmit({
      portfolioId: portfolio.id,
      targetValue: Number(value),
      mode,
      currency,
      occurredAt,
      timezone,
      note,
      idempotencyKey,
    });
  }

  const fieldLabel = mode === 'target'
    ? `มูลค่าพอร์ตรวมที่ต้องการ (${currency})`
    : mode === 'deposit' ? `จำนวนเงินที่เติม (${currency})` : `จำนวนเงินที่ถอน (${currency})`;
  const confirmLabel = mode === 'deposit' ? 'ยืนยันเติมเงิน' : mode === 'withdrawal' ? 'ยืนยันถอนเงิน' : 'ยืนยันการปรับยอด';
  const cash = summary?.cashBalance ?? 0;

  return <Modal
    isOpen={open}
    onClose={() => !pending && onClose()}
    title="ปรับยอดพอร์ต"
    className="scroll-pb-40"
  >
    <form className="space-y-4 pb-2" onSubmit={submit} data-testid="portfolio-value-sheet">
      {portfolios.length > 1 && <Field label="พอร์ตที่ต้องการปรับยอด">
        <select className="form-input min-h-12" value={portfolio?.id ?? ''} onChange={(event) => setPortfolioId(event.target.value)}>
          {portfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>}

      {/* Current state first, so the owner knows what they are changing. */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[var(--radius-control)] bg-[var(--surface-hover)] p-3">
          <p className="figure-label">มูลค่าพอร์ตตอนนี้</p>
          <p className="figure-data mt-1 break-all text-[var(--text)]">{money(summary?.totalValue ?? null)}</p>
        </div>
        <div className="rounded-[var(--radius-control)] bg-[var(--surface-hover)] p-3">
          <p className="figure-label">เงินสดตอนนี้</p>
          <p className="figure-data mt-1 break-all text-[var(--text)]">{money(summary?.cashBalance ?? null)}</p>
        </div>
      </div>

      <div
        className="grid grid-cols-3 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-elevated)] p-1"
        role="radiogroup"
        aria-label="ต้องการทำอะไร"
      >
        {MODES.map((item) => <button
          key={item.key}
          type="button"
          role="radio"
          aria-checked={mode === item.key}
          data-testid={`portfolio-value-mode-${item.key}`}
          onClick={() => chooseMode(item.key)}
          className={`min-h-11 rounded-[var(--radius-mark)] px-2 text-sm font-bold transition-colors ${mode === item.key
            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
        >{item.label}</button>)}
      </div>

      <Field
        label={fieldLabel}
        helper={currency === 'THB' ? 'ระบบจะแปลงเป็น USD ด้วยอัตราแลกเปลี่ยนจากเซิร์ฟเวอร์' : undefined}
      >
        <DecimalInput value={value} onChange={setValue} placeholder="0.00" />
      </Field>

      <div className="flex flex-wrap gap-2" role="group" aria-label="จำนวนเงินลัด">
        {mode === 'deposit' && QUICK_AMOUNTS[currency].map((amount) => <QuickChip
          key={amount}
          onClick={() => addQuick(amount)}
        >+{amount.toLocaleString('en-US')}</QuickChip>)}
        {mode === 'withdrawal' && <>
          {[25, 50].map((share) => <QuickChip
            key={share}
            disabled={cash <= 0}
            onClick={() => setValue(floor2(displayAmount(cash) * share / 100))}
          >{share}% ของเงินสด</QuickChip>)}
          <QuickChip disabled={cash <= 0} onClick={() => setValue(floor2(displayAmount(cash)))}>ถอนทั้งหมด</QuickChip>
        </>}
        {mode === 'target' && summary?.totalValue != null && <QuickChip
          onClick={() => setValue(floor2(displayAmount(summary.totalValue!)))}
        >เริ่มจากยอดปัจจุบัน</QuickChip>}
      </div>

      {portfolio?.isLegacy && <p className="rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] p-3 text-xs text-[var(--warning)]">
        พอร์ต Default / Legacy: การปรับยอดนี้เพิ่มหรือลดเงินสดเท่านั้น ไม่ได้เปลี่ยนต้นทุนหรือจำนวนสินทรัพย์ที่นำเข้ามา
      </p>}

      <div className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3" data-testid="portfolio-value-preview">
        <dl className="space-y-2 text-sm">
          <BeforeAfter
            label="มูลค่าพอร์ต"
            beforeLabel="มูลค่าปัจจุบัน"
            before={money(summary?.totalValue ?? null)}
            afterLabel="มูลค่าใหม่"
            after={preview?.ok ? money(preview.targetTotalUsd) : '—'}
          />
          <BeforeAfter
            label="เงินสด"
            beforeLabel="เงินสดก่อนปรับ"
            before={money(summary?.cashBalance ?? null)}
            afterLabel="เงินสดหลังปรับ"
            after={preview?.ok ? money(preview.cashAfterUsd) : '—'}
          />
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 border-t border-[var(--border)] pt-2">
            <dt className="text-xs text-[var(--text-muted)]">จะบันทึกเป็น</dt>
            <dd className={`figure-data font-semibold ${preview?.ok ? (preview.deltaUsd > 0 ? 'text-positive' : 'text-negative') : 'text-[var(--text-muted)]'}`}>
              {preview?.ok
                ? `${preview.type === 'deposit' ? 'เติมเงินเข้าพอร์ต' : 'ถอนเงินออกจากพอร์ต'} ${preview.deltaUsd > 0 ? '+' : '−'}${money(Math.abs(preview.deltaUsd))}`
                : '—'}
            </dd>
          </div>
        </dl>
        <p className="mt-3 flex gap-1.5 text-xs leading-5 text-[var(--text-muted)]">
          <Info aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
          <span>จำนวนหุ้น จำนวนสัญญา และต้นทุนของสินทรัพย์ที่ถืออยู่จะไม่เปลี่ยนแปลง และเงินเข้า–ออกนี้ไม่ถูกนับเป็นกำไรหรือขาดทุน ทั้งจำนวนเงินและ % การเติบโต</span>
        </p>
      </div>

      {preview && !preview.ok && preview.code !== 'no-change' && <p role="alert" className="rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] p-3 text-sm text-[var(--warning)]">
        {preview.message}
        {preview.code === 'insufficient-cash' && preview.maxWithdrawableUsd !== undefined && <span className="mt-1 block text-xs">
          ตอนนี้ถอนได้สูงสุด {money(preview.maxWithdrawableUsd)}
          {preview.minimumTotalUsd !== undefined && <> ทำให้ยอดต่ำสุดที่ปรับได้คือ {money(preview.minimumTotalUsd)}</>}
          {' '}หากต้องการต่ำกว่านี้ ให้ขายสินทรัพย์ก่อน หรือแก้รายการใน Transaction Ledger
        </span>}
      </p>}
      {preview && !preview.ok && preview.code === 'no-change' && <p className="text-xs text-[var(--text-muted)]">{preview.message}</p>}

      {/* Date and note are rarely changed, so they wait one tap down. "Now" is already filled in. */}
      <div className="rounded-[var(--radius-control)] border border-[var(--border)]">
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((current) => !current)}
          className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm text-[var(--text-secondary)]"
        >
          <span>วันเวลา และหมายเหตุ <span className="text-xs text-[var(--text-muted)]">(ค่าเริ่มต้น: ตอนนี้)</span></span>
          <ChevronDown aria-hidden="true" size={16} className={`shrink-0 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
        </button>
        <div hidden={!moreOpen} className="space-y-3 border-t border-[var(--border)] p-3">
          <Field label="วันและเวลาที่ปรับยอด" error={dateError}>
            <input
              type="datetime-local"
              className="form-input"
              max={maximumTransactionDateTimeLocal(timezone)}
              value={occurredAt.slice(0, 16)}
              onChange={(event) => { setOccurredAt(event.target.value); setDateError(''); }}
            />
          </Field>
          <div className="flex flex-wrap gap-2" role="group" aria-label="เหตุผลที่ใช้บ่อย">
            {RECONCILIATION_NOTE_PRESETS.map((preset) => <QuickChip
              key={preset}
              pressed={note === preset}
              onClick={() => setNote(note === preset ? '' : preset)}
            >{preset}</QuickChip>)}
          </div>
          <Field label="หมายเหตุ / เหตุผล (ไม่บังคับ)">
            <textarea
              className="form-input h-auto py-3"
              maxLength={500}
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-[var(--negative)]">{error}</p>}

      <div className="sticky bottom-0 -mx-1 flex gap-2 bg-[var(--surface)] px-1 pb-[max(.25rem,env(safe-area-inset-bottom))] pt-2">
        <Button type="button" variant="outline" className="flex-1" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" className="flex-1" disabled={pending || !isOnline || !preview?.ok}>
          {pending ? 'กำลังบันทึก…' : confirmLabel}
        </Button>
      </div>
    </form>
  </Modal>;
}

function QuickChip({ children, onClick, disabled = false, pressed }: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return <button
    type="button"
    disabled={disabled}
    aria-pressed={pressed}
    onClick={onClick}
    className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${pressed
      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]'
      : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'}`}
  >{children}</button>;
}

/** "before → after" on one line: the change is the arrow, not two separate boxes to compare. */
function BeforeAfter({ label, beforeLabel, before, afterLabel, after }: {
  label: string;
  beforeLabel: string;
  before: string;
  afterLabel: string;
  after: string;
}) {
  return <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
    <dd className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 font-semibold">
      <span className="sr-only">{beforeLabel}</span>
      <span className="figure-data break-all text-[var(--text-secondary)]">{before}</span>
      <ArrowRight aria-hidden="true" size={14} className="shrink-0 text-[var(--text-muted)]" />
      <span className="sr-only">{afterLabel}</span>
      <span className="figure-data break-all text-[var(--text)]">{after}</span>
    </dd>
  </div>;
}
