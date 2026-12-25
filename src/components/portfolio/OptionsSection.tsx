'use client';

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Edit3, Target, Trash2 } from 'lucide-react';
import { createPortfolioTransactionAction, deletePortfolioTransactionAction, updatePortfolioTransactionAction } from '@/app/portfolio/actions';
import { deleteOptionTargetAction, upsertOptionTargetAction } from '@/app/portfolio/target-actions';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { useToast } from '@/src/components/ui/Toast';
import { calculateOptionTarget } from '@/src/lib/portfolio/options/calculations';
import { isInternalOptionContractSymbol } from '@/src/lib/portfolio/options/contract-symbol-status';
import {
  optionPositionMarketSymbol,
  optionPositionTitle,
} from '@/src/lib/portfolio/options/presentation';
import type { OptionPositionSummary, OptionTarget, OptionTargetMode } from '@/src/lib/portfolio/options/types';
import type { PortfolioRecord, PortfolioTransaction, PortfolioTransactionType } from '@/src/lib/portfolio/types';
import type { MarketSession } from '@/src/lib/market-data/market-session';
import type { SupportedCurrency } from '@/src/lib/market-data/fx/types';
import { formatPortfolioMoney, gainColor, signedMoney, signedPercent } from '@/src/lib/portfolio/presentation';
import {
  OptionMetric,
  OptionPositionCard,
  optionDisplayTime,
  quoteNumber,
} from './tracker/OptionPositionCard';
import { estimateCashAfterTransaction } from '@/src/lib/portfolio/cash-preview';
import {
  currentDateTimeLocal,
  formatDateTimeLocal,
  maximumTransactionDateTimeLocal,
  validateTransactionDateTime,
} from '@/src/lib/portfolio/transaction-datetime';
import { DecimalInput, Field } from './FormControls';
import { SymbolPreview } from './SymbolPreview';
import {
  optionActionHelpers,
  optionActionTerms,
  transactionDisplayLabel,
  transactionLabels,
  type TransactionFormState,
} from './TransactionFormModal';
import { OptionSettlementDialog, type OptionSettlementSubmission } from './OptionSettlementDialog';
import { PositionToolAction } from './PositionToolAction';
import { settleOptionPositionAction } from '@/app/portfolio/option-settlement-actions';
import {
  OPTION_EXPIRY_LOCKED_HELPER,
  isOptionExpiryReached,
  type OptionSettlementAction,
} from '@/src/lib/portfolio/options/settlement';
import type { PortfolioToolContext } from '@/src/lib/tools/handoff';

const optionActions: PortfolioTransactionType[] = [
  'buy_to_open', 'sell_to_close', 'sell_to_open', 'buy_to_close', 'exercise', 'assignment', 'expired',
];

function emptyOptionForm(portfolioId = '', timezone = 'Asia/Bangkok'): TransactionFormState {
  return {
    portfolioId,
    type: 'buy_to_open',
    symbol: '',
    quantity: '1',
    price: '',
    amount: '',
    fee: '0',
    originalCurrency: 'USD',
    fxRateAtTransaction: '',
    occurredAt: currentDateTimeLocal(timezone),
    timezone,
    broker: '',
    note: '',
    underlyingSymbol: '',
    contractSymbol: '',
    optionKind: 'call',
    optionSide: 'long',
    strikePrice: '',
    expirationDate: '',
    multiplier: '100',
    idempotencyKey: crypto.randomUUID(),
  };
}

function editDateTime(value: string, timezone: string) {
  return formatDateTimeLocal(value, timezone) || `${value}T12:00`;
}

const displayTime = optionDisplayTime;

export function OptionsSection({ portfolio, portfolios, positions, targets, cashByPortfolioId, sharesBySymbol, marketDate, session, currency, usdThbRate, showBalances, isOnline, timezone, readOnly = false, sectionHidden = false, actionRequest = null, onActionRequestHandled }: {
  portfolio: PortfolioRecord;
  portfolios: PortfolioRecord[];
  positions: OptionPositionSummary[];
  targets: OptionTarget[];
  cashByPortfolioId: Record<string, number>;
  /**
   * Shares of each underlying held in THIS portfolio, from the same ledger
   * summary the page already computed. A Put exercise delivers shares, so the
   * preview has to know whether they are there — and the server checks it again
   * against fresh state before writing.
   */
  sharesBySymbol: Record<string, number>;
  /**
   * Today on the US exchange calendar, resolved on the server. An option expires
   * at the close of its expiration day in New York, so New York is the only
   * calendar that can say whether "หมดอายุ" is available yet — and passing it in
   * rather than reading a clock during render keeps the disabled state identical
   * on both sides of hydration.
   */
  marketDate: string;
  session: MarketSession;
  currency: SupportedCurrency;
  usdThbRate: string | null;
  showBalances: boolean;
  isOnline: boolean;
  timezone: string;
  /** True when the subscription may read this portfolio but not write to it. */
  readOnly?: boolean;
  /**
   * Hides the visible section while leaving every dialog mounted — the same
   * arrangement the manage panel uses. The page's one "เพิ่มสินทรัพย์" call to
   * action has to reach the option flow from screens that do not show a list of
   * option positions, and the flow renders through a portal, so hiding the
   * section cannot hide it.
   */
  sectionHidden?: boolean;
  actionRequest?: { id: number; type: 'buy' | 'sell' } | null;
  onActionRequestHandled?: () => void;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [expanded, setExpanded] = useState<string | null>(positions.find((item) => item.status === 'open')?.key ?? null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PortfolioTransaction | null>(null);
  const [deleting, setDeleting] = useState<PortfolioTransaction | null>(null);
  const [form, setForm] = useState<TransactionFormState>(() => emptyOptionForm(portfolio.id, timezone));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [targetPosition, setTargetPosition] = useState<OptionPositionSummary | null>(null);
  const [targetDeleting, setTargetDeleting] = useState<OptionTarget | null>(null);
  const [targetMode, setTargetMode] = useState<OptionTargetMode>('premium');
  const [targetValue, setTargetValue] = useState('');
  const [targetFee, setTargetFee] = useState('0');
  const [targetError, setTargetError] = useState('');
  /*
   * ใช้สิทธิ์ and หมดอายุ do not reopen the add-option form any more. They open a
   * confirmation over the position that was clicked, so nothing about the
   * contract is retyped and nothing about it can be mistyped.
   */
  /**
   * The settlement being composed, and the key that makes submitting it safe
   * to repeat.
   *
   * `idempotencyKey` is minted HERE — when the dialog opens — and not in the
   * submit handler, which is where it used to be. A key created per submit is
   * a new key on every click, so the `(portfolio_id, idempotency_key)` unique
   * constraint the database enforces never fires and a double-click settles
   * twice. A key created per MOUNT would be the opposite mistake: this section
   * is mounted for the life of the page, so every settlement a reader ever
   * made would collide with the first one.
   *
   * Per dialog opening is the unit that matches what a reader means by "this
   * settlement". A failed attempt keeps the same key, so retrying after an
   * error — including an error that was really a lost response to a write that
   * did land — is deduplicated rather than duplicated. Closing and reopening
   * mints a new one, because that is a new intention.
   *
   * `OptionPortfolioSheet` reaches the same place by mounting per open; this
   * dialog is always mounted, so the key rides on the state instead.
   */
  const [settlement, setSettlement] = useState<{
    action: OptionSettlementAction;
    position: OptionPositionSummary;
    idempotencyKey: string;
  } | null>(null);
  const [settlementError, setSettlementError] = useState('');
  const money = (value: number | null) => value === null ? '—' : formatPortfolioMoney(value, currency, usdThbRate, showBalances);
  const signed = (value: number | null) => value === null ? '—' : signedMoney(value, currency, usdThbRate, showBalances);
  const targetDeletingPosition = targetDeleting
    ? positions.find((position) => position.contractSymbol === targetDeleting.contractSymbol) ?? null
    : null;

  function change(name: keyof TransactionFormState, value: string) {
    setForm((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: '' }));
  }

  function openCreate(position?: OptionPositionSummary, type?: PortfolioTransactionType) {
    setEditing(null);
    setErrors({});
    const base = emptyOptionForm(portfolio.id, timezone);
    if (position) {
      const closeType = type ?? (position.side === 'long' ? 'sell_to_close' : 'buy_to_close');
      setForm({
        ...base,
        type: closeType,
        quantity: String(position.contracts),
        price: closeType === 'exercise' || closeType === 'assignment' || closeType === 'expired' ? '0' : '',
        underlyingSymbol: position.underlyingSymbol,
        contractSymbol: position.contractSymbol,
        optionKind: position.optionKind,
        optionSide: position.side,
        strikePrice: String(position.strikePrice),
        expirationDate: position.expirationDate,
        multiplier: String(position.multiplier),
      });
    } else {
      setForm({ ...base, type: type ?? 'buy_to_open' });
    }
    setFormOpen(true);
  }

  useEffect(() => {
    if (!actionRequest || readOnly) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (actionRequest.type === 'sell') {
        const longPosition = positions.find((position) => position.status === 'open' && position.side === 'long');
        openCreate(longPosition, 'sell_to_close');
      } else {
        openCreate(undefined, 'buy_to_open');
      }
      onActionRequestHandled?.();
    });
    return () => { active = false; };
    // The request id is the event boundary; form state and positions are snapshots for that event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionRequest?.id]);

  function openEdit(transaction: PortfolioTransaction) {
    setEditing(transaction);
    setErrors({});
    setForm({
      ...emptyOptionForm(transaction.portfolioId, timezone),
      portfolioId: transaction.portfolioId,
      type: transaction.type,
      quantity: transaction.quantity ?? '',
      price: transaction.price ?? '0',
      fee: transaction.fee ?? '0',
      originalCurrency: transaction.originalCurrency ?? 'USD',
      fxRateAtTransaction: transaction.fxRateAtTransaction ?? '',
      occurredAt: editDateTime(transaction.occurredAtTime ?? transaction.occurredAt, timezone),
      broker: transaction.broker ?? '',
      note: transaction.note ?? '',
      underlyingSymbol: transaction.underlyingSymbol ?? '',
      contractSymbol: transaction.contractSymbol ?? '',
      optionKind: transaction.optionKind ?? 'call',
      optionSide: transaction.optionSide ?? 'long',
      strikePrice: transaction.strikePrice ?? '',
      expirationDate: transaction.expirationDate ?? '',
      multiplier: transaction.multiplier ?? '100',
      idempotencyKey: transaction.idempotencyKey ?? crypto.randomUUID(),
    });
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setErrors({});
    setForm(emptyOptionForm(portfolio.id, timezone));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !isOnline) return;
    const dateTime = validateTransactionDateTime(form.occurredAt, form.timezone);
    if (!dateTime.ok) {
      setErrors((current) => ({ ...current, occurredAt: dateTime.message }));
      return;
    }
    startTransition(async () => {
      const result = editing
        ? await updatePortfolioTransactionAction(editing.id, form)
        : await createPortfolioTransactionAction(form);
      if (!result.ok) {
        setErrors(result.fields ?? {});
        addToast({ title: 'บันทึกออปชันไม่สำเร็จ', message: result.message, type: 'error' });
        return;
      }
      closeForm();
      addToast({ title: editing ? 'แก้ไขรายการออปชันแล้ว' : 'เพิ่มรายการออปชันแล้ว', message: 'เงินสด ต้นทุน และ P&L คำนวณใหม่จาก Ledger', type: 'success' });
      router.refresh();
    });
  }

  function confirmDelete() {
    if (!deleting || pending || !isOnline) return;
    startTransition(async () => {
      const result = await deletePortfolioTransactionAction(deleting.id);
      if (!result.ok) {
        addToast({ title: 'ลบรายการไม่สำเร็จ', message: result.message, type: 'error' });
        return;
      }
      setDeleting(null);
      addToast({ title: 'ลบรายการออปชันแล้ว', type: 'success' });
      router.refresh();
    });
  }

  /**
   * The settlement write. It sends which position and how many contracts — never
   * a strike, a side or an expiry — because the server resolves the contract from
   * the ledger itself and re-checks cash, shares and the expiry date there.
   */
  function submitSettlement(submission: OptionSettlementSubmission) {
    if (!settlement || pending || !isOnline) return;
    setSettlementError('');
    startTransition(async () => {
      const result = await settleOptionPositionAction({
        portfolioId: portfolio.id,
        positionKey: settlement.position.key,
        action: submission.action,
        contracts: submission.contracts,
        occurredAt: submission.occurredAt,
        timezone,
        note: submission.note,
        idempotencyKey: settlement.idempotencyKey,
      });
      if (!result.ok) {
        setSettlementError(result.message);
        addToast({ title: submission.action === 'exercise' ? 'ใช้สิทธิ์ไม่สำเร็จ' : 'บันทึกหมดอายุไม่สำเร็จ', message: result.message, type: 'error' });
        return;
      }
      setSettlement(null);
      addToast({
        title: submission.action === 'exercise' ? 'บันทึกการใช้สิทธิ์แล้ว' : 'บันทึกสัญญาหมดอายุแล้ว',
        message: 'เงินสด จำนวนหุ้น และจำนวนสัญญาคำนวณใหม่จาก Ledger',
        type: 'success',
      });
      router.refresh();
    });
  }

  function openTarget(position: OptionPositionSummary) {
    const target = targets.find((item) => item.contractSymbol === position.contractSymbol);
    setTargetPosition(position);
    setTargetMode(target?.mode ?? 'premium');
    setTargetValue(target ? String(target.targetValue) : '');
    setTargetFee(target ? String(target.estimatedFee) : '0');
    setTargetError('');
  }

  const targetPreview = useMemo(() => {
    if (!targetPosition || targetValue === '' || !Number.isFinite(Number(targetValue)) || !Number.isFinite(Number(targetFee || 0))) return null;
    try {
      return calculateOptionTarget(targetPosition, targetMode, Number(targetValue), Number(targetFee || 0));
    } catch {
      return null;
    }
  }, [targetFee, targetMode, targetPosition, targetValue]);

  function submitTarget(event: FormEvent) {
    event.preventDefault();
    if (!targetPosition || !targetPreview || pending || !isOnline) {
      setTargetError('กรุณากรอกเป้าหมายที่คำนวณได้');
      return;
    }
    const existing = targets.find((item) => item.contractSymbol === targetPosition.contractSymbol);
    startTransition(async () => {
      const result = await upsertOptionTargetAction({
        portfolioId: portfolio.id,
        id: existing?.id,
        contractSymbol: targetPosition.contractSymbol,
        mode: targetMode,
        targetValue: Number(targetValue),
        estimatedFee: Number(targetFee || 0),
      });
      if (!result.ok) {
        setTargetError(result.message);
        return;
      }
      setTargetPosition(null);
      addToast({ title: 'บันทึกเป้าหมายขายแล้ว', message: 'ระบบติดตามในแอปเมื่อเปิดหรือรีเฟรชหน้าพอร์ต และไม่ส่งคำสั่งซื้อขาย', type: 'success' });
      router.refresh();
    });
  }

  function confirmTargetDelete() {
    if (!targetDeleting || pending || !isOnline) return;
    startTransition(async () => {
      const result = await deleteOptionTargetAction(targetDeleting.id);
      if (!result.ok) {
        addToast({ title: 'ลบเป้าหมายไม่สำเร็จ', message: result.message, type: 'error' });
        return;
      }
      setTargetDeleting(null);
      addToast({ title: 'ลบเป้าหมายขายแล้ว', type: 'success' });
      router.refresh();
    });
  }

  /*
   * The section states what is held and nothing more.
   *
   * It used to carry its own "เพิ่มรายการออปชัน" button twice — once beside the
   * heading and once inside the empty state — which read as two different ways
   * of adding an option next to the page's own add button. Adding is now one
   * call to action at the top of the page, and it arrives here as an
   * `actionRequest` opening this very same form.
   */
  return <>
    <section className={sectionHidden ? 'hidden' : 'min-w-0 space-y-3'}>
      <div className="min-w-0">
        <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-muted)]">สัญญาออปชันที่ถืออยู่</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">ทุก Action เป็นรายการใน Transaction Ledger และไม่ส่ง Order ไปโบรกเกอร์</p>
      </div>
      <p className="rounded-xl border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] px-3.5 py-3 text-xs text-[var(--warning)]">
        ราคาและมูลค่าปิดเป็นการประเมินจากข้อมูลตลาดจริง ไม่ใช่ราคาที่รับประกัน: Long ใช้ Bid สำหรับประมาณการปิด และ Short ใช้ Ask สำหรับประมาณการซื้อคืน
      </p>

      {positions.length === 0
        ? <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-8 text-center" data-testid="options-empty-state">
          <p className="font-semibold text-[var(--text)]">ยังไม่มีรายการออปชันใน Ledger</p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">เพิ่ม Call / Put ได้จากปุ่ม “เพิ่มสินทรัพย์” ด้านบนของหน้า</p>
        </div>
        : <div className="grid min-w-0 gap-3 xl:grid-cols-2" data-testid="options-position-list">
          {positions.map((position) => <OptionPositionCard
            key={position.key}
            position={position}
            expanded={expanded === position.key}
            showBalances={showBalances}
            timezone={timezone}
            marketDate={marketDate}
            session={session}
            money={money}
            signed={signed}
            onToggle={() => setExpanded((current) => current === position.key ? null : position.key)}
          >
            <OptionDetails
              position={position}
              target={targets.find((item) => item.contractSymbol === position.contractSymbol)}
              timezone={timezone}
              marketDate={marketDate}
              portfolioId={portfolio.id}
              money={money}
              signed={signed}
              onAction={(type) => openCreate(position, type)}
              onSettle={(action) => {
                setSettlementError('');
                setSettlement({ action, position, idempotencyKey: crypto.randomUUID() });
              }}
              onEdit={openEdit}
              onDelete={setDeleting}
              onTarget={() => openTarget(position)}
              onDeleteTarget={setTargetDeleting}
            />
          </OptionPositionCard>)}
        </div>}
    </section>

    <OptionSettlementDialog
      action={settlement?.action ?? null}
      position={settlement?.position ?? null}
      cashBalance={cashByPortfolioId[portfolio.id] ?? 0}
      underlyingShares={settlement ? sharesBySymbol[settlement.position.underlyingSymbol] ?? 0 : 0}
      timezone={timezone}
      defaultOccurredAt={currentDateTimeLocal(timezone)}
      pending={pending || !isOnline || readOnly}
      serverError={settlementError}
      onClose={() => { setSettlement(null); setSettlementError(''); }}
      onSubmit={submitSettlement}
    />
    <OptionTransactionModal
      open={formOpen}
      editing={Boolean(editing)}
      form={form}
      errors={errors}
      pending={pending || !isOnline}
      portfolios={portfolios}
      cashByPortfolioId={cashByPortfolioId}
      replacedTransaction={editing}
      onChange={change}
      onClose={() => !pending && closeForm()}
      onSubmit={submit}
    />
    <Modal isOpen={Boolean(deleting)} onClose={() => !pending && setDeleting(null)} title={`ลบ ${deleting ? transactionDisplayLabel(deleting) : 'รายการออปชัน'} หรือไม่`}>
      <p className="text-sm text-slate-300">การลบจะคำนวณเงินสด จำนวนสัญญา ต้นทุน และ P&amp;L ใหม่จาก Ledger ทั้งหมด และอาจถูกปฏิเสธหากทำให้รายการปิดภายหลังเกินจำนวนที่มี</p>
      <div className="mt-5 flex gap-2"><Button variant="outline" className="flex-1" onClick={() => setDeleting(null)}>ยกเลิก</Button><Button className="flex-1 bg-red-500 text-white hover:bg-red-400" disabled={pending || !isOnline || readOnly} onClick={confirmDelete}>ยืนยันการลบ</Button></div>
    </Modal>
    <Modal isOpen={Boolean(targetPosition)} onClose={() => !pending && setTargetPosition(null)} title={`เป้าหมายขาย ${targetPosition ? optionPositionTitle(targetPosition) : ''}`}>
      <form className="space-y-4" onSubmit={submitTarget}>
        <Field label="ตั้งเป้าหมายจาก">
          <select className="form-input" value={targetMode} onChange={(event) => setTargetMode(event.target.value as OptionTargetMode)}>
            <option value="premium">Target premium</option>
            <option value="profit_percent">Target profit %</option>
          </select>
        </Field>
        <Field label={targetMode === 'premium' ? 'Premium เป้าหมายต่อหุ้น' : 'กำไรเป้าหมาย (%)'}>
          <DecimalInput value={targetValue} onChange={setTargetValue} />
        </Field>
        <Field label="ค่าธรรมเนียมตอนปิดโดยประมาณ (USD)">
          <DecimalInput value={targetFee} onChange={setTargetFee} />
        </Field>
        {targetPreview && <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <TargetMetric label="Target premium" value={`$${targetPreview.targetPremium.toFixed(2)}`} />
          <TargetMetric label={targetPosition?.side === 'long' ? 'Estimated proceeds' : 'Estimated close cost'} value={money(Math.abs(targetPreview.estimatedProceeds))} />
          <TargetMetric label="Estimated P&L หลัง fee" value={signed(targetPreview.estimatedProfit)} tone={gainColor(targetPreview.estimatedProfit)} />
          <TargetMetric label="Estimated profit %" value={signedPercent(targetPreview.estimatedProfitPercent, showBalances)} tone={gainColor(targetPreview.estimatedProfit)} />
          <TargetMetric label="Fee" value={money(Number(targetFee || 0))} />
          <TargetMetric label="ระยะจาก Mark ปัจจุบัน" value={targetPreview.distanceFromCurrent === null ? '—' : `${targetPreview.distanceFromCurrent >= 0 ? '+' : ''}${targetPreview.distanceFromCurrent.toFixed(2)} (${targetPreview.distancePercent?.toFixed(2)}%)`} />
        </dl>}
        {targetError && <p role="alert" className="text-xs text-red-400">{targetError}</p>}
        <p className="text-xs text-slate-500">ติดตามในแอปเมื่อเปิดหรือรีเฟรชพอร์ต ไม่รับประกัน Push Notification และไม่ส่ง Order</p>
        <div className="flex gap-2"><Button type="button" variant="outline" className="flex-1" onClick={() => setTargetPosition(null)}>ยกเลิก</Button><Button type="submit" className="flex-1" disabled={pending || readOnly || !targetPreview}>บันทึกเป้าหมาย</Button></div>
      </form>
    </Modal>
    <Modal isOpen={Boolean(targetDeleting)} onClose={() => !pending && setTargetDeleting(null)} title="ลบเป้าหมายขายหรือไม่">
      <p className="text-sm text-slate-300">ระบบจะหยุดติดตามเป้าหมายของ {targetDeletingPosition ? optionPositionTitle(targetDeletingPosition) : 'สัญญาออปชันนี้'}</p>
      <div className="mt-5 flex gap-2"><Button variant="outline" className="flex-1" onClick={() => setTargetDeleting(null)}>ยกเลิก</Button><Button className="flex-1 bg-red-500 text-white hover:bg-red-400" disabled={pending || !isOnline || readOnly} onClick={confirmTargetDelete}>ยืนยันการลบ</Button></div>
    </Modal>
  </>;
}

/**
 * What the expanded half of an option card needs: the actions, the sell target
 * and the contract's own ledger rows. The card above it owns the summary
 * figures, so none of them are repeated here.
 */
interface OptionDetailsProps {
  position: OptionPositionSummary;
  target?: OptionTarget;
  timezone: string;
  marketDate: string;
  portfolioId: string;
  money: (value: number | null) => string;
  signed: (value: number | null) => string;
  onAction: (type: PortfolioTransactionType) => void;
  onSettle: (action: OptionSettlementAction) => void;
  onEdit: (transaction: PortfolioTransaction) => void;
  onDelete: (transaction: PortfolioTransaction) => void;
  onTarget: () => void;
  onDeleteTarget: (target: OptionTarget) => void;
}

/** The tool context for this contract, built from the position and nothing else. */
function optionToolContext(position: OptionPositionSummary, portfolioId: string): PortfolioToolContext {
  return {
    type: 'option',
    symbol: position.underlyingSymbol,
    optionKind: position.optionKind,
    side: position.side,
    strike: position.strikePrice,
    expiration: position.expirationDate,
    contracts: position.contracts,
    multiplier: position.multiplier,
    premium: position.averagePremium,
    mark: position.mark,
    underlyingPrice: position.underlyingPrice,
    impliedVolatility: position.impliedVolatility,
    contractSymbol: optionPositionMarketSymbol(position) ?? position.contractSymbol,
    portfolioId,
  };
}

function OptionDetails({ position, target, money, signed, timezone, marketDate, portfolioId, onAction, onSettle, onEdit, onDelete, onTarget, onDeleteTarget }: OptionDetailsProps) {
  /*
   * The four transaction verbs a holder of this side can use, in the order a
   * beginner meets them: add to the position, close it, use it, or let it lapse.
   * `exercise`/`assignment` and `expired` no longer reopen the add-option form —
   * they are settlements over this very contract, so they get their own
   * confirmation instead.
   */
  const actionTypes: PortfolioTransactionType[] = position.side === 'long'
    ? ['buy_to_open', 'sell_to_close', 'exercise', 'expired']
    : ['sell_to_open', 'buy_to_close', 'assignment', 'expired'];
  const expiryReached = isOptionExpiryReached(position.expirationDate, marketDate);
  const targetCalculation = (() => {
    if (!target || position.contracts <= 0) return null;
    try {
      return calculateOptionTarget(position, target.mode, target.targetValue, target.estimatedFee);
    } catch {
      return null;
    }
  })();
  return <div className="min-w-0 space-y-5">
    {position.status === 'open' && <div className="min-w-0 space-y-3" data-testid="option-action-row">
      {/*
        Transaction actions first, wrapping rather than scrolling: four short
        Thai labels fit two per row at 320px and one row from about 430px up, so
        nothing is ever hidden behind an overflow a thumb has to find.
      */}
      <div className="flex min-w-0 flex-wrap gap-2" data-testid="option-transaction-actions">
        {actionTypes.map((type) => {
          const settles = type === 'exercise' || type === 'expired';
          const locked = type === 'expired' && !expiryReached;
          return <Button
            key={type}
            size="sm"
            variant={type === 'buy_to_open' || type === 'sell_to_open' ? 'default' : 'outline'}
            data-testid={`option-action-${type}`}
            disabled={locked}
            /*
              The disabled button is a courtesy, not the rule: `settleOptionPositionAction`
              asks the exchange calendar again before it writes, so a submit that
              gets past this attribute is still refused.
            */
            title={locked ? OPTION_EXPIRY_LOCKED_HELPER : `${optionActionHelpers[type] ?? ''} (${optionActionTerms[type] ?? ''})`}
            onClick={() => settles ? onSettle(type as OptionSettlementAction) : onAction(type)}
          >{transactionLabels[type]}</Button>;
        })}
      </div>
      {!expiryReached && <p className="text-xs text-[var(--text-muted)]">หมดอายุ: {OPTION_EXPIRY_LOCKED_HELPER}</p>}
      {/*
        The tool sits on its own row, outlined and glyphed differently, because
        it is the one control here that writes nothing. Mixing it into the row
        above would put "จำลองสถานการณ์" a thumb-width from "ขายปิดสถานะ".
      */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
        <PositionToolAction
          context={optionToolContext(position, portfolioId)}
          label="จำลองสถานการณ์"
          source="portfolio.option-position"
        />
        <span className="min-w-0 break-words text-xs text-[var(--text-muted)]">คำนวณอย่างเดียว ไม่บันทึกรายการ</span>
      </div>
    </div>}
    <details className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-xs text-slate-400">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold text-slate-300">Technical details / Copy</summary>
      <div className="mt-2 flex min-w-0 items-center gap-2">
        <code className="min-w-0 flex-1 break-all">{optionPositionMarketSymbol(position) ?? position.contractSymbol}</code>
        <button
          type="button"
          className="min-h-11 rounded-lg border border-slate-700 px-3 text-slate-200"
          onClick={() => void navigator.clipboard?.writeText(optionPositionMarketSymbol(position) ?? position.contractSymbol)}
        >Copy</button>
      </div>
    </details>
    <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="flex items-center gap-2 text-sm font-bold text-white"><Target size={16} className="text-[#D4FF00]" /> เป้าหมายขาย</h4><p className="mt-1 text-xs text-slate-500">ติดตามในแอปเท่านั้น ไม่ส่ง Order</p></div>
        {position.status === 'open' && optionPositionMarketSymbol(position) && <Button size="sm" variant="outline" onClick={onTarget}>{target ? 'แก้ไขเป้าหมาย' : 'เพิ่มเป้าหมาย'}</Button>}
      </div>
      {target && targetCalculation ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-900/60 p-3 text-xs">
        <div className="min-w-0 flex-1">
          <p><strong className="text-slate-200">{target.mode === 'premium' ? `Target premium $${target.targetValue.toFixed(2)}` : `Target profit ${target.targetValue.toFixed(2)}%`}</strong>{target.triggeredAt ? <span className="mt-1 block text-slate-500">ถึงเป้าหมาย {displayTime(target.triggeredAt, timezone)}</span> : null}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <TargetMetric label="Target premium" value={`$${quoteNumber(target.targetPremium)}`} />
            <TargetMetric label={position.side === 'long' ? 'Estimated proceeds' : 'Estimated close cost'} value={money(Math.abs(targetCalculation.estimatedProceeds))} />
            <TargetMetric label="Estimated profit $ / %" value={`${signed(targetCalculation.estimatedProfit)} / ${targetCalculation.estimatedProfitPercent.toFixed(2)}%`} tone={gainColor(targetCalculation.estimatedProfit)} />
            <TargetMetric label="Fee" value={money(target.estimatedFee)} />
            <TargetMetric label="ระยะห่างจาก Mark" value={targetCalculation.distanceFromCurrent === null ? '—' : `${targetCalculation.distanceFromCurrent >= 0 ? '+' : ''}${quoteNumber(targetCalculation.distanceFromCurrent)} (${targetCalculation.distancePercent?.toFixed(2)}%)`} />
          </dl>
        </div>
        <button type="button" aria-label="ลบเป้าหมายขาย" onClick={() => onDeleteTarget(target)} className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-red-400"><Trash2 size={16} /></button>
      </div> : <p className="mt-3 text-xs text-slate-500">{isInternalOptionContractSymbol(position.contractSymbol) && !optionPositionMarketSymbol(position) ? 'ตั้งเป้าหมายได้เมื่อจับคู่สัญญากับข้อมูลตลาดแล้ว' : 'ยังไม่ได้ตั้งเป้าหมาย'}</p>}
    </section>
    <section>
      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Transaction history</h4>
      <div className="mt-2 divide-y divide-slate-800">{position.transactions.map((transaction) => <div key={transaction.id} className="flex min-w-0 items-center gap-2 py-2 text-xs">
        <span className="min-w-0 flex-1"><strong className="text-slate-200">{transactionDisplayLabel(transaction)}</strong><span className="block text-slate-500">{displayTime(transaction.occurredAtTime ?? transaction.occurredAt, timezone)} · {Number(transaction.quantity).toLocaleString('th-TH', { maximumFractionDigits: 8 })} สัญญา × ${Number(transaction.normalizedPriceUsd ?? transaction.price ?? 0).toFixed(2)} · ค่าธรรมเนียม {money(Number(transaction.normalizedFeeUsd ?? transaction.fee ?? 0))}</span></span>
        <button type="button" aria-label={`แก้ไข ${transactionDisplayLabel(transaction)}`} onClick={() => onEdit(transaction)} className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"><Edit3 size={16} /></button>
        <button type="button" aria-label={`ลบ ${transactionDisplayLabel(transaction)}`} onClick={() => onDelete(transaction)} className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-red-400"><Trash2 size={16} /></button>
      </div>)}</div>
    </section>
  </div>;
}

function OptionTransactionModal({ open, editing, form, errors, pending, portfolios, cashByPortfolioId, replacedTransaction, onChange, onClose, onSubmit }: {
  open: boolean;
  editing: boolean;
  form: TransactionFormState;
  errors: Record<string, string>;
  pending: boolean;
  portfolios: PortfolioRecord[];
  cashByPortfolioId: Record<string, number>;
  replacedTransaction?: PortfolioTransaction | null;
  onChange: (name: keyof TransactionFormState, value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const firstRef = useRef<HTMLSelectElement>(null);
  const noPremium = form.type === 'exercise' || form.type === 'assignment' || form.type === 'expired';
  const premiumTotal = Number(form.price || 0) * Number(form.quantity || 0) * Number(form.multiplier || 0);
  const helperPrice = form.price || '1.94';
  const helperContracts = form.quantity || '1';
  const helperMultiplier = form.multiplier || '100';
  const helperPremiumTotal = Number(helperPrice) * Number(helperContracts) * Number(helperMultiplier);
  const fee = Number(form.fee || 0);
  const isCredit = form.type === 'sell_to_open' || form.type === 'sell_to_close';
  const estimatedCashFlow = noPremium ? 0 : isCredit ? premiumTotal - fee : -(premiumTotal + fee);
  const cashAfter = estimateCashAfterTransaction(cashByPortfolioId[form.portfolioId] ?? 0, form, replacedTransaction);
  return <Modal isOpen={open} onClose={onClose} initialFocusRef={firstRef} title={editing ? 'แก้ไขรายการออปชัน' : 'เพิ่มรายการออปชัน'} className="max-w-2xl overflow-x-hidden">
    <form className="min-w-0 space-y-4" data-testid="option-transaction-form" onSubmit={onSubmit}>
      <Field label="พอร์ตปลายทาง" error={errors.portfolioId} helper={editing ? 'รายการเดิมเปลี่ยนพอร์ตไม่ได้ เพื่อรักษา audit trail' : 'รายการนี้จะบันทึกใน Transaction Ledger ของพอร์ตที่เลือกเท่านั้น'}>
        <select ref={firstRef} className="form-input" value={form.portfolioId} disabled={editing} onChange={(event) => onChange('portfolioId', event.target.value)}>
          {portfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <p className="rounded-lg bg-slate-950/50 p-3 text-xs text-slate-400">บันทึกรายการที่เกิดขึ้นแล้วเท่านั้น ไม่มีการส่งคำสั่งซื้อขายไปยังโบรกเกอร์</p>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className={form.type === 'expired' ? undefined : 'sm:col-span-2'}>
          <Field label="ประเภทรายการ (Action)" error={errors.type} helper={optionActionHelpers[form.type]}><select className="form-input" value={form.type} onChange={(event) => onChange('type', event.target.value)}>{optionActions.map((type) => <option key={type} value={type}>{transactionLabels[type]} ({optionActionTerms[type]})</option>)}</select></Field>
        </div>
        {form.type === 'expired' && <Field label="ฝั่งสัญญา (Long / Short)" error={errors.optionSide}><select className="form-input" value={form.optionSide} onChange={(event) => onChange('optionSide', event.target.value)}><option value="long">Long</option><option value="short">Short</option></select></Field>}
        <SymbolPreview label="หุ้นแม่ (Underlying)" value={form.underlyingSymbol} onChange={(value) => onChange('underlyingSymbol', value)} error={errors.underlyingSymbol} />
        <Field label="ประเภทออปชัน (Call / Put)" error={errors.optionKind}><select className="form-input" value={form.optionKind} onChange={(event) => onChange('optionKind', event.target.value)}><option value="call">Call</option><option value="put">Put</option></select></Field>
        <Field label="ราคาใช้สิทธิ (Strike)" error={errors.strikePrice}><DecimalInput value={form.strikePrice} onChange={(value) => onChange('strikePrice', value)} /></Field>
        <Field label="วันหมดอายุ (Expiration)" error={errors.expirationDate}><input type="date" className="form-input" value={form.expirationDate} onChange={(event) => onChange('expirationDate', event.target.value)} /></Field>
        <Field label="จำนวนสัญญา (Contracts)" error={errors.quantity}><DecimalInput value={form.quantity} onChange={(value) => onChange('quantity', value)} /></Field>
        <Field
          label={form.originalCurrency === 'USD' ? 'Premium ต่อหุ้น (USD)' : 'Premium ต่อหุ้น (THB)'}
          error={errors.price}
          helper={noPremium ? 'ใช้สิทธิ์ / ถูกใช้สิทธิ์ / หมดอายุ ใช้ 0' : `$${helperPrice} × ${helperContracts} × ${helperMultiplier} = ${isCredit ? 'เครดิต' : 'ต้นทุน'} $${helperPremiumTotal.toLocaleString('en-US', { maximumFractionDigits: 2 })}`}
        ><DecimalInput value={form.price} onChange={(value) => onChange('price', value)} /></Field>
        <Field label="ตัวคูณต่อสัญญา (Multiplier)" error={errors.multiplier} helper="ค่าเริ่มต้น 100 และแก้ไขได้"><DecimalInput value={form.multiplier} onChange={(value) => onChange('multiplier', value)} /></Field>
        <Field label={`ค่าธรรมเนียม (Fee · ${form.originalCurrency})`} error={errors.fee}><DecimalInput value={form.fee} onChange={(value) => onChange('fee', value)} /></Field>
        <Field label="สกุลเงินต้นฉบับ" error={errors.originalCurrency}><select className="form-input" value={form.originalCurrency} onChange={(event) => onChange('originalCurrency', event.target.value)}><option value="USD">USD ($)</option><option value="THB">THB (฿)</option></select></Field>
        {form.originalCurrency === 'THB' && <Field label="USD/THB ณ เวลารายการ" error={errors.fxRateAtTransaction}><DecimalInput value={form.fxRateAtTransaction} onChange={(value) => onChange('fxRateAtTransaction', value)} /></Field>}
        <div className={form.originalCurrency === 'THB' ? 'sm:col-span-2' : undefined}>
          <Field label="วันและเวลารายการ (Date)" error={errors.occurredAt}><input type="datetime-local" className="form-input" value={form.occurredAt.slice(0, 16)} max={maximumTransactionDateTimeLocal(form.timezone)} onChange={(event) => onChange('occurredAt', event.target.value)} /></Field>
        </div>
      </div>
      {!noPremium && <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-sm text-slate-300">
        <p>Estimated {isCredit ? 'credit' : 'debit'}: <strong className="font-mono">{form.originalCurrency === 'USD' ? '$' : '฿'}{Math.abs(estimatedCashFlow).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></p>
        <p className="mt-1 text-xs text-slate-500">Premium × contracts × multiplier {isCredit ? '− fee' : '+ fee'}</p>
        {form.originalCurrency === 'USD' && Number(form.price) >= 100 && <p role="alert" className="mt-2 text-xs text-amber-300">ตรวจสอบหน่วย Premium: เมื่อกรอก {form.price} ต้นทุน/เครดิตก่อนค่าธรรมเนียมคือ ${premiumTotal.toLocaleString('en-US', { maximumFractionDigits: 2 })}{form.price === '194' ? ' (กรอก 194 หมายถึง $19,400 สำหรับ 1 สัญญา × 100)' : ''}</p>}
      </div>}
      <div className={`rounded-xl border p-3 text-sm ${cashAfter !== null && cashAfter < 0 ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-slate-800 bg-slate-950/50 text-slate-300'}`}>
        <p>เงินสดหลังรายการ: <strong className="font-mono">{cashAfter === null ? 'คำนวณไม่ได้จนกว่าข้อมูลจะครบ' : `$${cashAfter.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</strong></p>
        {cashAfter !== null && cashAfter < 0 && <p className="mt-1 text-xs">เงินสดติดลบ โปรดตรวจเงินฝากย้อนหลังหรือสถานะ Margin</p>}
      </div>
      <Field label="หมายเหตุ (Note · ไม่บังคับ)" error={errors.note}><textarea className="form-input h-auto py-3" rows={3} maxLength={500} value={form.note} onChange={(event) => onChange('note', event.target.value)} /></Field>
      <div className="sticky bottom-0 flex gap-2 bg-[#151B28] py-2"><Button type="button" variant="outline" className="flex-1" onClick={onClose}>ยกเลิก</Button><Button type="submit" className="flex-1" disabled={pending}>{pending ? 'กำลังบันทึก…' : 'บันทึกรายการ'}</Button></div>
    </form>
  </Modal>;
}

function TargetMetric({ label, value, tone = 'text-white' }: { label: string; value: string; tone?: string }) {
  return <div className="min-w-0"><dt className="text-slate-500">{label}</dt><dd className={`mt-1 break-words font-mono font-semibold ${tone}`}>{value}</dd></div>;
}
