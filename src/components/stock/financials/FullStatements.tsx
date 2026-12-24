'use client';

import { useState } from 'react';
import { Modal } from '@/src/components/ui/Modal';
import {
  STATEMENTS, currencyName, periodEndText, summarizePeriod, yearEarlier,
} from '@/src/lib/financials/presentation';
import type { CompanyFinancials } from '@/src/lib/financials/types';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { RevenueIncomeChart } from './RevenueIncomeChart';
import { StatementTable } from './StatementTable';

function PeriodToggle({ value, onChange, quarterly, annual }: {
  value: 'quarter' | 'year'; onChange: (next: 'quarter' | 'year') => void; quarterly: boolean; annual: boolean;
}) {
  return (
    <div role="group" aria-label="เลือกงวดของงบ" className="flex w-fit shrink-0 rounded-[var(--radius-control)] bg-[var(--surface)] p-1">
      {([['quarter', 'รายไตรมาส', quarterly], ['year', 'รายปี', annual]] as const).map(([id, label, available]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          disabled={!available}
          onClick={() => onChange(id)}
          className={`min-h-11 rounded-[8px] px-3 text-sm font-semibold transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${value === id ? 'bg-[var(--surface-elevated)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Every line the company filed, on a screen of its own. */
export function FullStatements({ data, isOpen, onClose }: {
  data: CompanyFinancials; isOpen: boolean; onClose: () => void;
}) {
  const hasQuarters = data.quarters.length > 0;
  const [mode, setMode] = useState<'quarter' | 'year'>(hasQuarters ? 'quarter' : 'year');
  const { currency } = data;
  const history = hasQuarters ? data.quarters : data.annual;
  const latest = history.at(-1)!;
  const shown = mode === 'quarter' ? data.quarters.slice(-8) : data.annual.slice(-5);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`งบฉบับเต็ม ${data.symbol}`}
      className="h-[100dvh] max-w-none rounded-none border-0 bg-[var(--bg)] pt-[env(safe-area-inset-top)] sm:h-[calc(100dvh-2rem)] sm:max-w-[1200px] sm:border"
    >
      <div
        className="space-y-6 pb-[env(safe-area-inset-bottom)]"
        style={{ '--financials-revenue': 'color-mix(in srgb, var(--text-muted) 75%, var(--bg))' } as React.CSSProperties}
      >
        <div>
          <p className="text-base font-semibold leading-7 text-[var(--text)]" data-testid="financials-summary">{summarizePeriod(latest, yearEarlier(latest, history))}</p>
          <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
            {periodEndText(latest)} · สกุลเงิน{currencyName(currency)} ตามที่บริษัทรายงาน
          </p>
        </div>
        <PeriodToggle value={mode} onChange={setMode} quarterly={hasQuarters} annual={data.annual.length > 0} />
        <section aria-label="รายได้และกำไรสุทธิ" className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--text)]">รายได้และกำไรสุทธิ</h3>
          <RevenueIncomeChart key={mode} periods={shown} currency={currency} />
        </section>
        <section aria-label="ตารางงบการเงิน" className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--text)]">ตารางงบการเงิน</h3>
          <div className="border-b border-[var(--hairline)]">
            {STATEMENTS.map((statement) => (
              <StatementTable key={statement.id} statement={statement} periods={shown} currency={currency} />
            ))}
          </div>
        </section>
        {data.splits.length > 0 && (
          <p className="text-[13px] leading-5 text-[var(--text-muted)]">
            ปรับ EPS และจำนวนหุ้นย้อนหลังตามการแตกหรือรวมหุ้นแล้ว: {data.splits.map((split) => split.ratio >= 1
              ? `แตก 1 เป็น ${Number(split.ratio.toFixed(2))}` : `รวม ${Number((1 / split.ratio).toFixed(2))} เป็น 1`)
              .map((text, index) => data.splitsVerified ? `${text} (${formatThaiDateOnly(data.splits[index].date)})` : text).join(', ')}
          </p>
        )}
      </div>
    </Modal>
  );
}
