'use client';

import { useState, type FormEvent } from 'react';
import { Info } from 'lucide-react';
import { Button } from '@/src/components/ui/Button';
import { Modal } from '@/src/components/ui/Modal';
import { DecimalInput, Field } from './FormControls';
import { planHoldingReconciliation } from '@/src/lib/portfolio/holding-reconciliation';
import { currentDateTimeLocal } from '@/src/lib/portfolio/transaction-datetime';
import type { HoldingSummary } from '@/src/lib/portfolio/types';

export interface HoldingReconcileSubmission {
  portfolioId: string;
  type: 'initial_position' | 'disposal';
  symbol: string;
  quantity: string;
  price: string;
  fee: string;
  amount: string;
  originalCurrency: 'USD';
  occurredAt: string;
  timezone: string;
  note: string;
  idempotencyKey: string;
}

function usd(value: number | null) {
  return value === null || !Number.isFinite(value)
    ? '—'
    : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

/**
 * "แก้ให้ตรงกับโบรก" for one holding: type what the broker app shows, see the
 * one ledger row that closes the gap, confirm. Amounts are USD because that is
 * what a US broker shows for a US share.
 */
export function HoldingReconcileSheet({
  open,
  portfolioId,
  holding,
  timezone,
  pending,
  error,
  idempotencyKey,
  onClose,
  onSubmit,
}: {
  open: boolean;
  portfolioId: string;
  holding: HoldingSummary;
  timezone: string;
  pending: boolean;
  error: string;
  idempotencyKey: string;
  onClose: () => void;
  onSubmit: (submission: HoldingReconcileSubmission) => void;
}) {
  const [quantity, setQuantity] = useState(String(holding.quantity));
  const [averageCost, setAverageCost] = useState('');
  const [salePrice, setSalePrice] = useState(holding.marketPrice === null ? '' : String(holding.marketPrice));

  const parsedQuantity = quantity.trim() === '' ? Number.NaN : Number(quantity);
  const plan = planHoldingReconciliation({
    currentQuantity: holding.quantity,
    currentAverageCost: holding.averageCost,
    targetQuantity: parsedQuantity,
    targetAverageCost: averageCost.trim() === '' ? null : Number(averageCost),
    salePrice: salePrice.trim() === '' ? null : Number(salePrice),
  });
  const removing = Number.isFinite(parsedQuantity) && parsedQuantity < holding.quantity;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !plan.ok) return;
    onSubmit({
      portfolioId,
      type: plan.type,
      symbol: holding.symbol,
      quantity: plan.quantity,
      price: plan.price,
      fee: '0',
      amount: plan.type === 'initial_position' ? '0' : '',
      originalCurrency: 'USD',
      occurredAt: currentDateTimeLocal(timezone),
      timezone,
      note: 'แก้ให้ตรงกับโบรก',
      idempotencyKey,
    });
  }

  return <Modal isOpen={open} onClose={() => !pending && onClose()} title={`แก้ ${holding.symbol} ให้ตรงกับโบรก`}>
    <form className="space-y-4 pb-2" onSubmit={submit} data-testid="holding-reconcile-sheet">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[var(--radius-control)] bg-[var(--surface-hover)] p-3">
          <p className="figure-label">จำนวนในแอปตอนนี้</p>
          <p className="figure-data mt-1 text-[var(--text)]">{holding.quantity.toLocaleString('en-US', { maximumFractionDigits: 8 })}</p>
        </div>
        <div className="rounded-[var(--radius-control)] bg-[var(--surface-hover)] p-3">
          <p className="figure-label">ต้นทุนเฉลี่ยตอนนี้</p>
          <p className="figure-data mt-1 text-[var(--text)]">{usd(holding.averageCost)}</p>
        </div>
      </div>

      <Field label="จำนวนหุ้นที่โบรกแสดง">
        <DecimalInput value={quantity} onChange={setQuantity} placeholder="0" />
      </Field>
      {!removing && <Field label="ต้นทุนเฉลี่ยที่โบรกแสดง (USD)" helper="เว้นว่างได้ ถ้าต้นทุนตรงอยู่แล้ว">
        <DecimalInput value={averageCost} onChange={setAverageCost} placeholder={holding.averageCost.toFixed(2)} />
      </Field>}
      {removing && <Field label="ราคาที่ขายหุ้นส่วนที่เกินไป (USD)" helper="ค่าเริ่มต้นคือราคาตลาดตอนนี้">
        <DecimalInput value={salePrice} onChange={setSalePrice} placeholder="0.00" />
      </Field>}

      <div className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-sm" data-testid="holding-reconcile-preview">
        {plan.ok
          ? <>
            <p className="font-semibold text-[var(--text)]">
              {plan.type === 'initial_position'
                ? `จะเพิ่ม ${plan.quantity} หุ้น เป็นรายการนำเข้า ที่ ${usd(Number(plan.price))}/หุ้น`
                : `จะบันทึกขาย ${plan.quantity} หุ้น ที่ ${usd(Number(plan.price))}/หุ้น`}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              หลังปรับ: {Number.isFinite(parsedQuantity) ? parsedQuantity.toLocaleString('en-US', { maximumFractionDigits: 8 }) : '—'} หุ้น · ต้นทุนเฉลี่ย {usd(plan.resultingAverageCost)}
            </p>
            {!plan.averageMatches && <p className="mt-2 text-xs text-[var(--warning)]">
              {plan.type === 'disposal'
                ? 'การขายไม่เปลี่ยนต้นทุนเฉลี่ยของหุ้นที่เหลือ ถ้าต้นทุนยังไม่ตรง ให้แก้ราคาในรายการซื้อเดิมที่ Transaction Ledger'
                : 'ต้นทุนเฉลี่ยที่ต้องการต่ำกว่าที่ทำได้ด้วยการเพิ่มหุ้น จึงเพิ่มหุ้นที่ราคานั้นแทน ถ้าต้นทุนยังไม่ตรง ให้แก้รายการซื้อเดิม'}
            </p>}
          </>
          : <p className={plan.code === 'no-change' ? 'text-[var(--text-muted)]' : 'text-[var(--warning)]'} role={plan.code === 'no-change' ? undefined : 'alert'}>{plan.message}</p>}
        <p className="mt-3 flex gap-1.5 text-xs leading-5 text-[var(--text-muted)]">
          <Info aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
          <span>หุ้นที่เพิ่มจะไม่หักเงินสด และไม่ถูกนับเป็นกำไร ส่วนหุ้นที่ลดจะบันทึกเป็นการขาย เงินสดจะเพิ่มตามราคาขาย</span>
        </p>
      </div>

      {error && <p role="alert" className="text-sm text-[var(--negative)]">{error}</p>}

      <div className="sticky bottom-0 -mx-1 flex gap-2 bg-[var(--surface)] px-1 pb-[max(.25rem,env(safe-area-inset-bottom))] pt-2">
        <Button type="button" variant="outline" className="flex-1" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" className="flex-1" disabled={pending || !plan.ok}>{pending ? 'กำลังบันทึก…' : 'ยืนยันการปรับ'}</Button>
      </div>
    </form>
  </Modal>;
}
