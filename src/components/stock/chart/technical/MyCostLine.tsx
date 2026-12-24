'use client';

import { resultAt } from '@/src/lib/portfolio/cost-line';
import type { StockPosition } from '@/src/lib/stock-context/types';

export const COST_LINE_COLOR = '#3b82f6';

const signedPercent = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

/**
 * What the reader holds and how it stands. In privacy mode only the percentage
 * remains, because the average cost and the amount are the reader's own money.
 */
export function MyCostLine({ position, price, currency, precision, visible, adjusted }: {
  position: StockPosition | null;
  price: number | null;
  currency: string;
  precision: number;
  visible: boolean;
  adjusted: boolean;
}) {
  if (!position || position.status === 'none') return null;
  const frame = 'border-b border-[#242733] px-3 py-1.5 text-[11px] leading-relaxed text-slate-400';
  if (position.status !== 'held') {
    return (
      <p className={frame} data-testid="my-cost">
        {position.status === 'split-unclear'
          ? 'คุณมีหุ้นนี้ แต่พบการแตกหรือรวมหุ้นที่ยังไม่ได้บันทึกในพอร์ต จึงยังไม่ขีดเส้นต้นทุน กรุณาบันทึกรายการนั้นก่อน'
          : 'อ่านต้นทุนจากพอร์ตไม่สำเร็จ จึงไม่ได้ขีดเส้นต้นทุน'}
      </p>
    );
  }
  const result = price == null ? null : resultAt(price, position);
  const gain = result != null && result.amount >= 0;
  const money = (value: number, digits = 2) => `${currency}${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  return (
    <p className={frame} data-testid="my-cost">
      <span aria-hidden="true" className="mr-1.5 inline-block h-0.5 w-3 align-middle" style={{ backgroundColor: COST_LINE_COLOR }} />
      <b className="font-semibold text-slate-200">ต้นทุนของฉัน</b>{' '}
      {visible ? <span className="font-mono text-slate-100">{money(position.averageCost, precision)}</span> : 'ซ่อนตัวเลขและเส้นบนกราฟอยู่ (เปิดดูได้จากหน้าพอร์ต)'}
      {result && (
        <>
          {' · '}{gain ? 'กำไร' : 'ขาดทุน'}{' '}
          <b className={`font-mono ${gain ? 'text-emerald-300' : 'text-rose-300'}`}>
            {visible && `${money(Math.abs(result.amount))} `}
            {result.percent != null && (visible ? `(${signedPercent(result.percent)})` : signedPercent(result.percent))}
          </b>
        </>
      )}
      <span className="text-slate-500">
        {' · '}ไม่รวมปันผล
        {adjusted && ' · แท่งเก่าถูกปรับลดตามปันผล จึงอาจต่ำกว่าราคาที่ซื้อจริง'}
        {position.splitApplied && ' · ปรับตามการแตกหุ้นที่ไม่ได้บันทึกในพอร์ตแล้ว'}
        {!position.splitsChecked && ' · ยังตรวจการแตกหุ้นไม่ได้'}
      </span>
    </p>
  );
}
