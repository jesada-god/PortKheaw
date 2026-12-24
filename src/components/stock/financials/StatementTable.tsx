'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatThaiDateOnly } from '@/src/lib/presentation/datetime';
import { formatStatementValue, shortPeriodName, type Statement } from '@/src/lib/financials/presentation';
import type { StatementPeriod } from '@/src/lib/financials/types';

/** One statement, folded until asked for. Newest period first, names pinned. */
export function StatementTable({ statement, periods, currency, defaultOpen = false }: {
  statement: Statement;
  /** Oldest first, as the rest of the tab keeps them. */
  periods: StatementPeriod[];
  currency: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const columns = [...periods].reverse();
  const rows = statement.rows.filter((row) => columns.some((period) => period.values[row.id] !== undefined));
  const hasDerived = rows.some((row) => columns.some((period) => period.derived.includes(row.id)));

  return (
    <div className="border-t border-[var(--hairline)]" data-testid={`statement-${statement.id}`}>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-12 w-full items-center gap-2 text-left text-sm font-semibold text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          {statement.title}
          <ChevronDown aria-hidden="true" size={16} className={`text-[var(--text-muted)] transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </h4>
      <div id={panelId} hidden={!open} className="pb-4">
        {rows.length === 0 ? <p className="text-sm text-[var(--text-muted)]">ไม่มีข้อมูล</p> : (
          <>
            <p className="mb-2 text-[13px] text-[var(--text-muted)]">
              หน่วย: ล้าน {currency}{statement.id === 'income' ? ` ยกเว้น EPS เป็น ${currency} ต่อหุ้น และจำนวนหุ้นเป็นล้านหุ้น` : ''}
            </p>
            <div className="overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`ตาราง${statement.title}`}>
              <table className="w-max min-w-full border-collapse text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 w-36 min-w-36 bg-[var(--bg)] py-2 pr-3 text-left text-[13px] font-medium text-[var(--text-muted)] sm:w-56 sm:min-w-56">รายการ</th>
                    {columns.map((period) => (
                      <th key={period.periodEnd} scope="col" className="whitespace-nowrap px-3 py-2 text-right text-[13px] font-semibold text-[var(--text-secondary)]">
                        {shortPeriodName(period)}
                        <span className="block font-normal text-[var(--text-muted)]">{formatThaiDateOnly(period.periodEnd)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-[var(--hairline)]">
                      <th scope="row" className={`sticky left-0 z-10 w-36 min-w-36 bg-[var(--bg)] py-2.5 pr-3 text-left sm:w-56 sm:min-w-56 ${row.strong ? 'font-semibold text-[var(--text)]' : 'font-normal text-[var(--text-secondary)]'}`}>
                        {row.label}
                      </th>
                      {columns.map((period) => {
                        const value = period.values[row.id];
                        return (
                          <td key={period.periodEnd} className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${value === undefined ? 'text-[13px] text-[var(--text-muted)]' : 'text-[var(--text)]'} ${row.strong ? 'font-semibold' : ''}`}>
                            {formatStatementValue(row, value)}
                            {period.derived.includes(row.id) && <span className="text-[var(--text-muted)]" aria-label="คำนวณจากยอดสะสม">*</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasDerived && (
              <p className="mt-2 text-[13px] leading-5 text-[var(--text-muted)]">
                * บริษัทรายงานเป็นยอดสะสม จึงลบงวดก่อนหน้าออก เช่น ไตรมาส 4 = ทั้งปี ลบ 9 เดือนแรก · EPS ไม่ใช้วิธีนี้
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
