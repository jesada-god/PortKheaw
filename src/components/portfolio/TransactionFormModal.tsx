'use client';

import { useRef, type FormEvent } from 'react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import type {
  PortfolioTransaction,
  PortfolioTransactionType,
  PortfolioType,
} from '@/src/lib/portfolio/types';
import { DecimalInput, Field } from './FormControls';
import { SavedMark } from './SavedMark';
import { SymbolPreview } from './SymbolPreview';
import { estimateCashAfterTransaction } from '@/src/lib/portfolio/cash-preview';
import { maximumTransactionDateTimeLocal } from '@/src/lib/portfolio/transaction-datetime';

export interface TransactionFormState {
  portfolioId: string;
  type: PortfolioTransactionType;
  symbol: string;
  quantity: string;
  price: string;
  amount: string;
  fee: string;
  originalCurrency: 'USD' | 'THB';
  fxRateAtTransaction: string;
  occurredAt: string;
  timezone: string;
  broker: string;
  note: string;
  underlyingSymbol: string;
  contractSymbol: string;
  optionKind: 'call' | 'put';
  optionSide: 'long' | 'short';
  strikePrice: string;
  expirationDate: string;
  multiplier: string;
  idempotencyKey: string;
  /**
   * Dividend only, new rows only: the tax withheld before the dividend landed.
   * Saved as a second `fee` row — see `dividend-tax.ts`.
   */
  withholdingTax?: string;
}

/**
 * What each ledger row is called on screen — in Thai, for a beginner.
 *
 * The option rows used to keep their English trading verbs (`Buy to Open`,
 * `Exercise`, `Expired`), which is the vocabulary of somebody who already knows
 * what those do. A first-time holder reading their own position could not tell
 * `Sell to Close` from `Exercise`, and the two move very different things.
 *
 * This is a DISPLAY map and nothing else: `PortfolioTransactionType` is the
 * stored enum, unchanged, so every row already in the ledger keeps its meaning
 * and its history keeps reading correctly — only the words above it changed.
 */
export const transactionLabels: Record<PortfolioTransactionType, string> = {
  acquisition: 'ซื้อหุ้น / ETF',
  disposal: 'ขายหุ้น / ETF',
  initial_position: 'นำเข้าสถานะตั้งต้น',
  dividend: 'รับเงินปันผล (Dividend)',
  deposit: 'ฝากเงิน',
  withdrawal: 'ถอนเงิน',
  fee: 'ค่าธรรมเนียม',
  adjustment: 'ปรับยอดเงินสด',
  transfer_out: 'ย้ายเงินออก',
  transfer_in: 'รับเงินโอนระหว่างพอร์ต',
  buy_to_open: 'ซื้อเพิ่ม',
  sell_to_close: 'ขายปิดสถานะ',
  sell_to_open: 'ขายเปิดสถานะ',
  buy_to_close: 'ซื้อปิดสถานะ',
  exercise: 'ใช้สิทธิ์',
  assignment: 'ถูกใช้สิทธิ์',
  expired: 'หมดอายุ',
  split: 'แตกหุ้น / รวมหุ้น',
};

/**
 * One sentence saying what the action does, shown under the button that does it.
 * Same map for the option action row and the option form's type selector, so the
 * explanation a reader gets cannot depend on where they met the action.
 */
export const optionActionHelpers: Partial<Record<PortfolioTransactionType, string>> = {
  buy_to_open: 'ซื้อสัญญาออปชันเพิ่ม',
  sell_to_close: 'ขายสัญญาที่ถืออยู่เพื่อปิดสถานะ',
  sell_to_open: 'ขายสัญญาเพื่อเปิดสถานะ Short',
  buy_to_close: 'ซื้อสัญญาคืนเพื่อปิดสถานะ Short',
  exercise: 'ใช้สิทธิ์ตามราคา Strike ของสัญญา',
  assignment: 'บันทึกเมื่อถูกคู่สัญญาใช้สิทธิ์',
  expired: 'บันทึกสัญญาเมื่อถึงวันหมดอายุ',
};

/**
 * The label for one actual row, which for an option settlement names the kind of
 * contract too: "ใช้สิทธิ์ Call" and "ใช้สิทธิ์ Put" move opposite things, and a
 * history that called both "ใช้สิทธิ์" would leave a reader working out which
 * from the cash column. Display only — the stored `transaction_type` is
 * untouched, so history written before this reads exactly the same.
 */
export function transactionDisplayLabel(transaction: {
  type: PortfolioTransactionType;
  optionKind?: 'call' | 'put' | null;
  quantity?: string | null;
  price?: string | null;
}): string {
  if (transaction.type === 'split') {
    // "แตกหุ้น 10 ต่อ 1" / "รวมหุ้น 1 ต่อ 10": the ratio IS the event.
    const after = Number(transaction.quantity);
    const before = Number(transaction.price);
    if (!(after > 0 && before > 0)) return transactionLabels.split;
    return `${after >= before ? 'แตกหุ้น' : 'รวมหุ้น'} ${after} ต่อ ${before}`;
  }
  const base = transactionLabels[transaction.type];
  const settles = transaction.type === 'exercise' || transaction.type === 'assignment';
  return settles && transaction.optionKind
    ? `${base} ${transaction.optionKind === 'call' ? 'Call' : 'Put'}`
    : base;
}

/** The English trading term, kept for readers who already know it. */
export const optionActionTerms: Partial<Record<PortfolioTransactionType, string>> = {
  buy_to_open: 'Buy to Open',
  sell_to_close: 'Sell to Close',
  sell_to_open: 'Sell to Open',
  buy_to_close: 'Buy to Close',
  exercise: 'Exercise',
  assignment: 'Assignment',
  expired: 'Expired',
};

const selectableTypes: PortfolioTransactionType[] = [
  'acquisition', 'disposal', 'initial_position', 'deposit', 'withdrawal', 'dividend', 'fee', 'adjustment', 'split',
];

const helpers: Partial<Record<PortfolioTransactionType, string>> = {
  acquisition: 'เพิ่มจำนวนหุ้นและหักเงินสด รวมค่าธรรมเนียมเข้าในต้นทุน',
  disposal: 'ลดจำนวนหุ้น รับเงินสดหลังหักค่าธรรมเนียม และคำนวณกำไรที่รับรู้',
  initial_position: 'นำเข้าจำนวน ต้นทุนเฉลี่ย และเงินสดตั้งต้น โดยไม่สร้างกำไรในวันนำเข้า',
  dividend: 'เพิ่มเงินสดและนับเป็นกำไรที่รับรู้',
  split: 'จำนวนหุ้นที่ถืออยู่คูณตามสัดส่วน ต้นทุนรวมและเงินสดเท่าเดิม ไม่นับเป็นกำไรหรือขาดทุน',
  deposit: 'เพิ่มเงินสดและเงินฝากสุทธิ แต่ไม่ใช่กำไร',
  withdrawal: 'ลดเงินสดและเงินฝากสุทธิ แต่ไม่ใช่ขาดทุน',
  fee: 'หักค่าใช้จ่ายที่เกิดขึ้นแล้วออกจากเงินสด',
  adjustment: 'ปรับยอดเพื่อแก้ข้อมูลย้อนหลัง จำนวนบวกเพิ่มเงินสด จำนวนลบลดเงินสด และไม่สร้าง P&L',
};

export function TransactionFormModal({ open, editing, form, errors, pending, portfolios, cashByPortfolioId, replacedTransaction, saved = null, onChange, onClose, onSubmit }: {
  open: boolean;
  editing: boolean;
  form: TransactionFormState;
  errors: Record<string, string>;
  pending: boolean;
  portfolios: Array<{ id: string; name: string; type: PortfolioType }>;
  cashByPortfolioId: Record<string, number>;
  replacedTransaction?: PortfolioTransaction | null;
  /** Set once the server has confirmed the row: the form is over and says so. */
  saved?: { title: string; symbol?: string } | null;
  onChange: (name: keyof TransactionFormState, value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const assetType = form.type === 'acquisition' || form.type === 'disposal' || form.type === 'initial_position';
  const signedAmount = form.type === 'adjustment';
  const cashAfter = estimateCashAfterTransaction(cashByPortfolioId[form.portfolioId] ?? 0, form, replacedTransaction);
  const destinationType = portfolios.find((portfolio) => portfolio.id === form.portfolioId)?.type ?? 'LEGACY';
  const allowedTypes = destinationType === 'OPTION'
    ? (['deposit', 'withdrawal', 'fee', 'adjustment'] as PortfolioTransactionType[])
    : selectableTypes;
  const visibleTypes = editing && !allowedTypes.includes(form.type) ? [form.type, ...allowedTypes] : allowedTypes;
  return <Modal
    isOpen={open}
    onClose={onClose}
    initialFocusRef={firstFieldRef}
    title={editing ? 'แก้ไขรายการใน Transaction Ledger' : 'เพิ่มรายการใน Transaction Ledger'}
    className="scroll-pb-40"
    cover={saved && <SavedMark title={saved.title} symbol={saved.symbol} onDone={onClose} />}
  >
    <form onSubmit={onSubmit} inert={saved !== null} className="space-y-4 pb-2" data-testid="portfolio-transaction-form">
      <Field label="พอร์ตปลายทาง" error={errors.portfolioId} helper={editing ? 'รายการเดิมเปลี่ยนพอร์ตไม่ได้ เพื่อรักษา audit trail' : 'รายการนี้จะบันทึกใน Transaction Ledger ของพอร์ตที่เลือกเท่านั้น'}>
        <select
          ref={firstFieldRef}
          value={form.portfolioId}
          disabled={editing}
          onChange={(event) => {
            const nextId = event.target.value;
            const nextType = portfolios.find((portfolio) => portfolio.id === nextId)?.type;
            onChange('portfolioId', nextId);
            if (nextType === 'OPTION' && !['deposit', 'withdrawal', 'fee', 'adjustment'].includes(form.type)) onChange('type', 'deposit');
          }}
          className="form-input min-h-12"
        >
          {portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
        </select>
      </Field>
      <p className="rounded-[var(--radius-control)] bg-[var(--surface-hover)] p-3 text-xs text-[var(--text-secondary)]">
        ใช้บันทึกรายการที่เกิดขึ้นแล้วเท่านั้น ระบบนี้ไม่เชื่อมต่อและไม่ส่งคำสั่งไปยังตลาดหรือโบรกเกอร์
      </p>
      <Field label="ประเภทรายการ" error={errors.type} helper={helpers[form.type]}>
        <select value={form.type} onChange={(event) => onChange('type', event.target.value)} className="form-input min-h-12">
          {visibleTypes.map((value) => <option key={value} value={value}>{transactionLabels[value]}</option>)}
        </select>
      </Field>

      {form.type === 'split' ? <div className="grid gap-4 sm:grid-cols-2" data-testid="split-fields">
        <div className="sm:col-span-2">
          <SymbolPreview value={form.symbol} onChange={(value) => onChange('symbol', value)} error={errors.symbol} />
        </div>
        <Field label="หุ้นใหม่" error={errors.quantity} helper="แตก 10 ต่อ 1 ใส่ 10">
          <DecimalInput value={form.quantity} onChange={(value) => onChange('quantity', value)} placeholder="10" />
        </Field>
        <Field label="ต่อหุ้นเดิม" error={errors.price} helper="รวมหุ้น 1 ต่อ 10 ใส่หุ้นใหม่ 1 ต่อหุ้นเดิม 10">
          <DecimalInput value={form.price} onChange={(value) => onChange('price', value)} placeholder="1" />
        </Field>
        <p className="text-xs leading-5 text-[var(--text-muted)] sm:col-span-2">
          ใช้วันเวลาที่หุ้นเริ่มซื้อขายด้วยราคาใหม่ รายการที่บันทึกหลังจากนั้นให้ใช้จำนวนหุ้นหลังแตกแล้ว
        </p>
      </div> : assetType ? <div className="grid gap-4 sm:grid-cols-2">
        <SymbolPreview value={form.symbol} onChange={(value) => onChange('symbol', value)} error={errors.symbol} />
        <Field label="จำนวน (Quantity)" error={errors.quantity}>
          <DecimalInput value={form.quantity} onChange={(value) => onChange('quantity', value)} />
        </Field>
        <Field label={`ราคา / ต้นทุนเฉลี่ยต่อหน่วย (${form.originalCurrency})`} error={errors.price}>
          <DecimalInput value={form.price} onChange={(value) => onChange('price', value)} />
        </Field>
        <Field label={`ค่าธรรมเนียม (${form.originalCurrency})`} error={errors.fee}>
          <DecimalInput value={form.fee} onChange={(value) => onChange('fee', value)} placeholder="0.00" />
        </Field>
        {form.type === 'initial_position' && <Field label={`เงินสดตั้งต้น (${form.originalCurrency})`} error={errors.amount} helper="ใส่ 0 ได้ หากต้องการนำเข้าเฉพาะสถานะหุ้น">
          <DecimalInput value={form.amount} onChange={(value) => onChange('amount', value)} placeholder="0.00" />
        </Field>}
      </div> : <Field label={form.type === 'dividend' ? `ปันผลก่อนหักภาษี (${form.originalCurrency})` : `จำนวนเงิน (${form.originalCurrency})`} error={errors.amount}>
        <DecimalInput value={form.amount} onChange={(value) => onChange('amount', value)} signed={signedAmount} />
      </Field>}
      {form.type === 'dividend' && !editing && <Field
        label={`ภาษีหัก ณ ที่จ่าย (${form.originalCurrency}) ไม่บังคับ`}
        error={errors.withholdingTax}
        helper="หุ้นสหรัฐฯ มักหักภาษีปันผล 15% สำหรับผู้ถือที่อยู่ไทย ใส่ไว้แล้วเงินสดจะตรงกับที่เข้าบัญชีจริง"
      >
        <div className="flex gap-2">
          <DecimalInput value={form.withholdingTax ?? ''} onChange={(value) => onChange('withholdingTax', value)} placeholder="0.00" />
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-[var(--radius-control)] border border-[var(--border)] px-3 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            disabled={!(Number(form.amount) > 0)}
            onClick={() => onChange('withholdingTax', (Math.round(Number(form.amount) * 15) / 100).toFixed(2))}
          >
            15%
          </button>
        </div>
      </Field>}

      <div className="grid gap-4 sm:grid-cols-2">
        {form.type !== 'split' && <Field label="สกุลเงินต้นฉบับ" error={errors.originalCurrency}>
          <select value={form.originalCurrency} onChange={(event) => onChange('originalCurrency', event.target.value)} className="form-input">
            <option value="USD">USD ($)</option>
            <option value="THB">THB (฿)</option>
          </select>
        </Field>}
        {form.originalCurrency === 'THB' && form.type !== 'split' && <Field label="อัตรา USD/THB ณ เวลารายการ" error={errors.fxRateAtTransaction} helper="จำนวน THB ต่อ 1 USD เก็บไว้กับรายการต้นฉบับ">
          <DecimalInput value={form.fxRateAtTransaction} onChange={(value) => onChange('fxRateAtTransaction', value)} />
        </Field>}
        <div className={form.originalCurrency === 'THB' || form.type === 'split' ? 'sm:col-span-2' : undefined}>
          <Field label="วันและเวลาที่เกิดรายการ" error={errors.occurredAt}>
          <input type="datetime-local" value={form.occurredAt.slice(0, 16)} max={maximumTransactionDateTimeLocal(form.timezone)} onChange={(event) => onChange('occurredAt', event.target.value)} className="form-input" />
          </Field>
        </div>
      </div>
      <Field label="หมายเหตุ (ไม่บังคับ)" error={errors.note}>
        <textarea value={form.note} onChange={(event) => onChange('note', event.target.value)} maxLength={500} rows={3} className="form-input h-auto py-3" />
      </Field>
      <div className={`rounded-[var(--radius-control)] border p-3 text-sm ${cashAfter !== null && cashAfter < 0 ? 'border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] text-[var(--warning)]' : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'}`}>
        <p>เงินสดหลังรายการ: <strong className="font-mono">{cashAfter === null ? 'คำนวณไม่ได้จนกว่าข้อมูลจำนวนเงินจะครบ' : `$${cashAfter.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</strong></p>
        {cashAfter !== null && cashAfter < 0 && <p className="mt-1 text-xs">เงินสดติดลบ โปรดตรวจเงินฝากย้อนหลังหรือสถานะ Margin</p>}
      </div>
      {/* Sticky stops at the body's padding, so it reaches down over it: fields used to
          show through the strip that was left under the buttons. */}
      <div className="sticky -bottom-4 -mx-1 flex gap-2 bg-[var(--surface)] px-1 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:-bottom-6 sm:pb-6">
        <Button type="button" variant="outline" className="flex-1" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" className="flex-1" disabled={pending}>{pending ? 'กำลังบันทึก…' : 'บันทึกรายการ'}</Button>
      </div>
    </form>
  </Modal>;
}
