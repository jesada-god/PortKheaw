'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { DataState } from '@/src/components/ui/DataState';
import { ResponsiveDialog } from '@/src/components/ui/ResponsiveDialog';
import { Skeleton } from '@/src/components/ui/Skeleton';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import {
  METHOD_NAME, UNAVAILABLE_TEXT, assumptionRows, comparedToPrice, reasonText, type FormatPrice,
} from '@/src/lib/valuation/presentation';
import type { UnavailableReason, ValuationResult } from '@/src/lib/valuation/types';
import styles from '../analysis.module.css';
import { usePriceDisplay } from '../price-display';
import { useValuation } from './useValuation';

const TONE = { up: 'text-[var(--a-up)]', down: 'text-[var(--a-down-text)]', flat: 'text-[var(--a-ink-3)]' } as const;
type Available = Extract<ValuationResult, { status: 'available' }>;

/** มูลค่าเหมาะสม: one number we worked out, why, and the working on tap. */
export function FairValueSection({ symbol, isFund, price }: {
  symbol: string;
  isFund: boolean;
  /** The header's own price in dollars, so the gap agrees with what the page shows. */
  price: number | null;
}) {
  const { state, retry } = useValuation(symbol, !isFund);
  const result = state.view?.result ?? null;
  const refused: UnavailableReason | null = isFund ? 'fund'
    : state.status !== 'ready' ? null
      : result === null ? (state.view.result === null ? state.view.reason : null)
        : result.status === 'unavailable' ? result.reason : null;

  return (
    <section aria-labelledby="fair-value-heading" data-testid="fair-value-card" className={`${styles.section} ${styles.alt} min-w-0`}>
      <h2 id="fair-value-heading" className={styles.label}>มูลค่าเหมาะสม</h2>
      {refused ? (
        <div className="mt-3">
          <p className={styles.h2}>ยังประเมินหุ้นนี้ไม่ได้</p>
          <p className="mt-1 text-[15px] leading-7 text-[var(--a-ink-2)]">{UNAVAILABLE_TEXT[refused]}</p>
        </div>
      ) : (
        <DataState
          state={state.status}
          onRetry={retry}
          className="mt-3"
          skeleton={<div className="grid gap-3"><Skeleton className="h-9 w-44" /><Skeleton className="h-4 w-36" /><Skeleton className="mt-2 h-20 w-full" /></div>}
        >
          {result?.status === 'available' && <Value result={result} price={price} />}
        </DataState>
      )}
      {result?.status === 'available' && !refused && (
        <p className={`${styles.small} mt-4`}>ประเมินโดย PortKheaw จากงบล่าสุด · ไม่ใช่คำแนะนำซื้อขาย</p>
      )}
    </section>
  );
}

function Value({ result, price }: { result: Available; price: number | null }) {
  const [open, setOpen] = useState(false);
  const display = usePriceDisplay('USD');
  const format: FormatPrice = (value) => display.format(value) ?? '';
  const gap = comparedToPrice(result.value, price);
  return (
    <>
      <p className="figure-lead mt-2 break-words text-[clamp(30px,9.7vw,38px)] font-semibold leading-[1.4] text-[var(--a-ink)]" data-testid="fair-value-amount">{format(result.value)}</p>
      {gap && <p className={`mt-1 text-base font-semibold ${TONE[gap.direction]}`}>{gap.text}</p>}
      <h3 className="mt-6 text-base font-semibold text-[var(--a-ink)]">เพราะอะไร</h3>
      <ul className="mt-2 grid gap-2">
        {result.reasons.map((reason) => (
          <li key={reason.id} className="flex min-w-0 gap-2.5 text-[15px] leading-7 text-[var(--a-ink-2)]">
            <span aria-hidden="true" className="mt-[0.7rem] size-1.5 shrink-0 rounded-full bg-[var(--a-ink-3)]" />
            <span className="min-w-0 break-words">{reasonText(reason, format)}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`${styles.link} mt-3 gap-1`}
      >
        ดูรายละเอียดการคำนวณ <ChevronRight aria-hidden="true" size={16} />
      </button>
      <ResponsiveDialog isOpen={open} onClose={() => setOpen(false)} title="รายละเอียดการคำนวณ">
        <Working result={result} format={format} />
      </ResponsiveDialog>
    </>
  );
}

function Rows({ items }: { items: Array<{ label: string; value: string }> }) {
  return (
    <dl className="mt-1 divide-y divide-[var(--hairline)]">
      {items.map(({ label, value }) => (
        <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5 text-sm">
          <dt className="min-w-0 text-[var(--text-muted)]">{label}</dt>
          <dd className="shrink-0 text-right font-semibold tabular-nums text-[var(--text)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Working({ result, format }: { result: Available; format: FormatPrice }) {
  return (
    <div className="min-w-0 space-y-6">
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">วิธีและน้ำหนัก</h3>
        <ul className="mt-1 divide-y divide-[var(--hairline)]">
          {result.methods.map((method) => (
            <li key={method.id} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5 text-sm">
              <span className="min-w-0 text-[var(--text)]">{METHOD_NAME[method.id]}<span className="block text-[13px] text-[var(--text-muted)]">น้ำหนัก {Math.round(method.weight * 100)}%</span></span>
              <span className="shrink-0 font-semibold tabular-nums text-[var(--text)]">{format(method.value)}</span>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-4 py-2.5 text-sm font-bold text-[var(--text)]">
            <span>มูลค่าเหมาะสม</span><span className="shrink-0 tabular-nums">{format(result.value)}</span>
          </li>
        </ul>
      </section>
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">สมมติฐาน</h3>
        <Rows items={assumptionRows(result.assumptions, format)} />
      </section>
      <section>
        <h3 className="text-sm font-semibold text-[var(--text)]">ข้อมูลที่ใช้</h3>
        <Rows items={[
          { label: 'งบถึงวันที่', value: formatThaiDateOnly(result.statement.periodEnd) },
          { label: 'บริษัทยื่นงบเมื่อ', value: formatThaiDateOnly(result.statement.filedAt) },
          { label: 'คำนวณจากราคาปิดวันที่', value: formatThaiDateOnly(result.date) },
        ]} />
      </section>
      <p className="text-[13px] leading-5 text-[var(--text-muted)]">ค่าหุ้นที่จ่ายพนักงานถูกหักเป็นต้นทุนแล้ว จำนวนหุ้นใช้ตัวเลขล่าสุดในงบ</p>
    </div>
  );
}
