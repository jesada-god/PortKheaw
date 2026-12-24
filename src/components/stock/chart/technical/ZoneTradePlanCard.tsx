'use client';

import { useId, useState } from 'react';
import { sizeZonePosition, type PositionSize, type ZoneTradePlan } from '@/src/lib/analytics/supply-demand';

const RISK_CHOICES = [0.5, 1, 2] as const;

function money(value: number, currency: string): string {
  return `${currency}${value.toFixed(2)}`;
}

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** Why not even one share fits, in the reader's own numbers. */
export function zeroSharesReason(size: PositionSize, entry: number, currency: string): string {
  if (size.limitedBy === 'capital') return `ซื้อไม่ได้แม้ 1 หุ้น: ทุนน้อยกว่าราคา 1 หุ้น (${money(entry, currency)})`;
  return `ซื้อไม่ได้แม้ 1 หุ้น: 1 หุ้นเสี่ยง ${money(size.riskPerShare, currency)} แต่ยอมเสียได้ ${money(size.riskBudget, currency)}`;
}

export interface ZoneTradePlanCardProps {
  plan: ZoneTradePlan;
  currency: string;
  /** Whether the entry/stop/target lines are drawn on the chart. */
  onChart: boolean;
  onToggleChart?(next: boolean): void;
}

/**
 * The zone trade plan: entry at Demand, stop below it, first targets at the
 * Supply zones above, the reward-to-risk that decides whether the trade is worth
 * taking at all, and a fixed-risk position size. It states plainly that it
 * manages risk and does not raise the odds — the backtest found no edge.
 */
export function ZoneTradePlanCard({ plan, currency, onChart, onToggleChart }: ZoneTradePlanCardProps) {
  const [capital, setCapital] = useState(1_000);
  const [riskPercent, setRiskPercent] = useState<number>(1);
  const capitalId = useId();
  const riskId = useId();

  if (plan.status !== 'ready') {
    return (
      <div className="mt-2 rounded-md border border-slate-700/60 bg-slate-900/40 px-2.5 py-2 text-[11px] text-slate-400" data-testid="sr-plan-unavailable">
        <b className="text-slate-300">แผนเทรดจากโซน:</b> {plan.reason}
      </div>
    );
  }

  const first = plan.targets[0];
  const size = sizeZonePosition(capital, riskPercent, plan.entry, plan.stop, first.price);

  return (
    <section
      aria-label="แผนเทรดจากโซน"
      className="mt-2 rounded-md border border-slate-700/60 bg-slate-950/40 p-2.5"
      data-testid="sr-plan"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-white">📋 แผนเทรดจากโซน (ฝั่งซื้อ)</h4>
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
          <input
            type="checkbox"
            className="accent-amber-400"
            checked={onChart}
            onChange={(event) => onToggleChart?.(event.target.checked)}
            data-testid="sr-plan-chart-toggle"
          />
          แสดงบนกราฟ
        </label>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-amber-300">จุดเข้า</dt>
        <dd className="text-right font-mono tabular-nums text-slate-100" data-testid="sr-plan-entry">
          {plan.entryMode === 'in-zone' ? 'ราคาอยู่ในโซนรับแล้ว · ' : 'ตั้งซื้อที่ขอบบนโซนรับ · '}
          {money(plan.entry, currency)}
        </dd>
        <dt className="text-rose-300">ตัดขาดทุน</dt>
        <dd className="text-right font-mono tabular-nums text-slate-100" data-testid="sr-plan-stop">
          {money(plan.stop, currency)} <span className="text-slate-500">({signed(-plan.riskPct)})</span>
        </dd>
        {plan.targets.map((target, index) => (
          <FragmentRow key={target.zoneId} index={index} price={money(target.price, currency)} move={signed(target.movePct)} rr={target.rr} />
        ))}
      </dl>

      <p
        className={`mt-1.5 rounded px-2 py-1 text-[11px] ${plan.meetsMinRr ? 'border border-emerald-400/30 bg-emerald-400/10 text-emerald-200' : 'border border-amber-400/30 bg-amber-400/10 text-amber-200'}`}
        data-testid="sr-plan-rr"
      >
        {plan.meetsMinRr
          ? `RR ถึงเป้าแรก 1:${plan.rr.toFixed(1)} ผ่านเกณฑ์ขั้นต่ำ 1:${plan.minRr}`
          : `RR ถึงเป้าแรกแค่ 1:${plan.rr.toFixed(1)} ต่ำกว่า 1:${plan.minRr} — กำไรไม่คุ้มความเสี่ยง ควรรอหรือข้ามไม้นี้`}
      </p>

      <div className="mt-2 border-t border-slate-800 pt-2" data-testid="sr-plan-size">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          <label htmlFor={capitalId}>ทุน</label>
          <input
            id={capitalId}
            type="number"
            inputMode="decimal"
            min={1}
            step={100}
            value={Number.isFinite(capital) ? capital : ''}
            onChange={(event) => setCapital(Number(event.target.value))}
            className="w-24 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-right font-mono text-slate-100"
            data-testid="sr-plan-capital"
          />
          <label htmlFor={riskId}>เสี่ยงต่อไม้</label>
          <select
            id={riskId}
            value={riskPercent}
            onChange={(event) => setRiskPercent(Number(event.target.value))}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-slate-100"
            data-testid="sr-plan-risk"
          >
            {RISK_CHOICES.map((choice) => <option key={choice} value={choice}>{choice}%</option>)}
          </select>
        </div>
        {size && size.shares === 0 ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300" data-testid="sr-plan-size-result">
            {zeroSharesReason(size, plan.entry, currency)}
          </p>
        ) : size ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300" data-testid="sr-plan-size-result">
            ซื้อได้ <b className="font-mono">{size.shares.toLocaleString('en-US')} หุ้น</b> ใช้เงิน <b className="font-mono">{money(size.notional, currency)}</b>
            {' · '}ขาดทุนสูงสุดถ้าโดน stop ≈ <b className="font-mono text-rose-300">{money(size.maxLoss, currency)}</b>
            {' · '}กำไรถ้าถึงเป้าแรก ≈ <b className="font-mono text-emerald-300">{money(size.gainAtTarget, currency)}</b>
            {size.limitedBy === 'capital' && <span className="text-slate-400"> · จำกัดตามทุน</span>}
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] text-slate-500">กรอกทุนเพื่อคำนวณจำนวนหุ้น</p>
        )}
      </div>

      <p className="mt-2 border-t border-slate-800 pt-2 text-[11px] leading-relaxed text-slate-300" data-testid="sr-plan-holder">
        <b className="text-slate-200">ถ้าถืออยู่แล้ว:</b> ทยอยขายทำกำไรที่ {money(plan.holder.takeProfit, currency)} ({signed(plan.holder.takeProfitPct)})
        {' · '}ตัดขาดทุนถ้าปิดต่ำกว่า {money(plan.holder.cutBelow, currency)} ({signed(plan.holder.cutPct)})
      </p>

      <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
        แผนนี้ช่วยคุมความเสี่ยงและไม่เข้าไม้ที่ไม่คุ้ม แต่ไม่ได้เพิ่มโอกาสชนะ — backtest พบว่าเข้าที่โซนรับแล้วขายที่โซนต้านได้ผลไม่ต่างจากการสุ่มจังหวะ
        · ยังไม่รวมค่าธรรมเนียม · ราคาเปิดกระโดดข้าม stop อาจทำให้ขาดทุนมากกว่าที่คำนวณ
      </p>
    </section>
  );
}

function FragmentRow({ index, price, move, rr }: { index: number; price: string; move: string; rr: number }) {
  return (
    <>
      <dt className="text-emerald-300">เป้าขาย {index + 1}</dt>
      <dd className="text-right font-mono tabular-nums text-slate-100" data-testid={`sr-plan-target-${index + 1}`}>
        {price} <span className="text-slate-500">({move} · 1:{rr.toFixed(1)})</span>
      </dd>
    </>
  );
}

export default ZoneTradePlanCard;
