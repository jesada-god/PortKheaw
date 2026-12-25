'use client';

import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { DetailPopover } from '@/src/components/ui/DetailPopover';
import { resultAt } from '@/src/lib/portfolio/cost-line';
import type { StockPosition } from '@/src/lib/stock-context/types';
import { formatSignedPercent, roundsToZero } from '@/src/utils/format';
import { ChartHeaderSlot } from './chart-header-slot';
import { money } from './price-scale';
import { RESISTANCE_TEXT, SUPPORT_TEXT } from './SupportResistancePanel';

/**
 * What the reader paid and how it stands, beside the price. In privacy mode only
 * the percentage remains, because the cost and the amount are the reader's own.
 */
export function MyCostLine({ position, price, currency, scale, visible, adjusted }: {
  position: StockPosition | null;
  price: number | null;
  currency: string;
  /** Shown price ÷ price in US dollars. */
  scale: number;
  visible: boolean;
  adjusted: boolean;
}) {
  const slot = useContext(ChartHeaderSlot);
  if (!position || position.status === 'none') return null;
  const place = (node: React.ReactElement) => (slot ? createPortal(node, slot) : node);
  if (position.status !== 'held') {
    return place(
      <p className="text-sm leading-relaxed text-[var(--text-secondary)]" data-testid="my-cost">
        {position.status === 'split-unclear'
          ? 'คุณมีหุ้นนี้ แต่พบการแตกหรือรวมหุ้นที่ยังไม่ได้บันทึกในพอร์ต จึงยังไม่ขีดเส้นต้นทุน กรุณาบันทึกรายการนั้นก่อน'
          : 'อ่านต้นทุนจากพอร์ตไม่สำเร็จ จึงไม่ได้ขีดเส้นต้นทุน'}
      </p>,
    );
  }
  const result = price == null ? null : resultAt(price, position);
  const gain = result != null && result.amount >= 0;
  const notes = [
    'กำไรขาดทุนไม่รวมปันผล',
    ...(visible ? [] : ['ซ่อนตัวเลขและเส้นบนกราฟอยู่ เปิดดูได้จากหน้าพอร์ต']),
    ...(visible && scale !== 1 ? ['คิดเป็นบาทด้วยเรตปัจจุบัน ไม่รวมกำไรขาดทุนจากค่าเงิน'] : []),
    ...(adjusted ? ['แท่งเก่าถูกปรับลดตามปันผล จึงอาจต่ำกว่าราคาที่ซื้อจริง'] : []),
    ...(position.splitApplied ? ['ปรับตามการแตกหุ้นที่ไม่ได้บันทึกในพอร์ตแล้ว'] : []),
    ...(position.splitsChecked ? [] : ['ยังตรวจการแตกหุ้นไม่ได้']),
  ];
  return place(
    <div className="flex items-center gap-2 text-[15px] tabular-nums text-[var(--text-secondary)]" data-testid="my-cost">
      <span>ต้นทุนของฉัน{visible && <span className="text-[var(--text)]"> {money(position.averageCost * scale, currency)}</span>}</span>
      {result?.percent != null && <span className={roundsToZero(result.percent) ? '' : gain ? SUPPORT_TEXT : RESISTANCE_TEXT}>{formatSignedPercent(result.percent)}</span>}
      <DetailPopover triggerLabel="ดูรายละเอียดต้นทุน" title="ต้นทุนของฉัน" testId="my-cost-info">
        <div className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {visible && result && (
            <p className="text-sm text-[var(--text)]">
              {gain ? 'กำไร' : 'ขาดทุน'} {money(Math.abs(result.amount) * scale, currency)} จาก {position.quantity.toLocaleString('en-US', { maximumFractionDigits: 6 })} หุ้น
            </p>
          )}
          {notes.map((note) => <p key={note}>{note}</p>)}
        </div>
      </DetailPopover>
    </div>,
  );
}
