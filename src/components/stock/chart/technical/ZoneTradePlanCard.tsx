'use client';

import { useId, useState } from 'react';
import { resultAt } from '@/src/lib/portfolio/cost-line';
import { sizeZonePosition, type PositionSize, type ZoneTradePlan } from '@/src/lib/analytics/supply-demand';

/**
 * What the backtest behind the zones found: 50 US stocks, five sectors,
 * walk-forward with no look-ahead, judged on holdout tickers from 2022 against a
 * random day matched on side, width, distance and trend.
 *
 * Re-run on 2026-12-24 with the point-in-time touch statistics: 70.9% bounce
 * against 70.8% for the random day over 16,669 unseen touches, and −0.104 R per
 * trade after costs over 7,467 (95% CI −0.132 to −0.076). Nothing to soften.
 */
export const ZONE_BACKTEST_FINDING =
  'ผลทดสอบย้อนหลังหุ้นสหรัฐ 50 ตัว: เข้าที่โซนได้ผลไม่ต่างจากสุ่มจังหวะ และไม่กำไรหลังหักต้นทุน จึงไม่ใช่สัญญาณซื้อขาย';
export const ZONE_PLAN_LIMITS =
  'ราคาอาจกระโดดข้าม stop ทำให้ขาดทุนเกินที่คำนวณ และตัวเลขด้านล่างยังไม่รวมค่าธรรมเนียม';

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

export interface HeldPosition { quantity: number; averageCost: number }

/** `กำไร $46.00 (+38.33%)` at a price, from what the reader really paid. */
function outcomeAt(price: number, position: HeldPosition, currency: string): string {
  const { amount, percent } = resultAt(price, position);
  return `${amount >= 0 ? 'กำไร' : 'ขาดทุน'} ${money(Math.abs(amount), currency)}${percent == null ? '' : ` (${signed(percent)})`}`;
}

export interface ZoneTradePlanCardProps {
  plan: ZoneTradePlan;
  currency: string;
  /** Whether the entry/stop/target lines are drawn on the chart. */
  onChart: boolean;
  onToggleChart?(next: boolean): void;
  position?: HeldPosition | null;
}

/**
 * The zone trade plan: entry at Demand, stop below it, first targets at the
 * Supply zones above, the reward-to-risk that decides whether the trade is worth
 * taking at all, and a fixed-risk position size. It states plainly that it
 * manages risk and does not raise the odds — the backtest found no edge.
 */
export function ZoneTradePlanCard({ plan, currency, onChart, onToggleChart, position = null }: ZoneTradePlanCardProps) {
  const [capital, setCapital] = useState(1_000);
  const [riskPercent, setRiskPercent] = useState<number>(1);
  const capitalId = useId();
  const riskId = useId();

  if (plan.status !== 'ready') {
    return (
      <section aria-label="แผนเทรดจากโซน" className="mt-4 border-t border-slate-800 pt-3" data-testid="sr-plan-unavailable">
        <h4 className="text-sm font-bold text-white">แผนเทรดจากโซน</h4>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-400" data-testid="sr-backtest-disclaimer">{ZONE_BACKTEST_FINDING}</p>
        <p className="mt-2 text-xs text-slate-300">{plan.reason}</p>
      </section>
    );
  }

  const first = plan.targets[0];
  const size = sizeZonePosition(capital, riskPercent, plan.entry, plan.stop, first.price);

  return (
    <section
      aria-label="แผนเทรดจากโซน"
      className="mt-4 border-t border-slate-800 pt-3"
      data-testid="sr-plan"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-white">แผนเทรดจากโซน (ฝั่งซื้อ)</h4>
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

      <p className="mb-3 mt-1 text-[11px] leading-relaxed text-slate-400" data-testid="sr-backtest-disclaimer">
        {ZONE_BACKTEST_FINDING} · {ZONE_PLAN_LIMITS}
      </p>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-slate-400">จุดเข้า</dt>
        <dd className="text-right font-mono tabular-nums text-slate-100" data-testid="sr-plan-entry">
          {plan.entryMode === 'in-zone' ? 'ราคาอยู่ในโซนรับแล้ว · ' : 'ตั้งซื้อที่ขอบบนโซนรับ · '}
          {money(plan.entry, currency)}
        </dd>
        <dt className="text-slate-400">ตัดขาดทุน</dt>
        <dd className="text-right font-mono tabular-nums text-slate-100" data-testid="sr-plan-stop">
          {money(plan.stop, currency)} <span className="text-slate-500">({signed(-plan.riskPct)})</span>
        </dd>
        {plan.targets.map((target, index) => (
          <FragmentRow key={target.zoneId} index={index} price={money(target.price, currency)} move={signed(target.movePct)} rr={target.rr} />
        ))}
      </dl>

      <p
        className="mt-3 rounded-md border border-slate-700 bg-slate-900/40 px-2.5 py-1.5 text-xs leading-relaxed text-slate-200"
        data-testid="sr-plan-rr"
      >
        ราคาต้องขึ้น {signed(first.movePct)} จากจุดเข้าจึงถึงเป้าแรก · RR 1:{plan.rr.toFixed(1)}{' '}
        {plan.meetsMinRr ? `ผ่านเกณฑ์ขั้นต่ำ 1:${plan.minRr}` : `ต่ำกว่าเกณฑ์ 1:${plan.minRr} กำไรไม่คุ้มความเสี่ยง`}
      </p>

      <div className="mt-3" data-testid="sr-plan-size">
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

      <p className="mt-3 text-[11px] leading-relaxed text-slate-300" data-testid="sr-plan-holder">
        {position ? (
          <>
            <b className="text-slate-200">คุณถืออยู่ ต้นทุน {money(position.averageCost, currency)}:</b>
            {' '}ถ้าขายที่ {money(plan.holder.takeProfit, currency)} = {outcomeAt(plan.holder.takeProfit, position, currency)}
            {' · '}จุดตัดถ้าปิดต่ำกว่า {money(plan.holder.cutBelow, currency)} = {outcomeAt(plan.holder.cutBelow, position, currency)}
            <span className="text-slate-500"> · คิดจากหุ้นที่ถือทั้งหมด</span>
          </>
        ) : (
          <>
            <b className="text-slate-200">ถ้าถืออยู่แล้ว:</b> ทยอยขายทำกำไรที่ {money(plan.holder.takeProfit, currency)} ({signed(plan.holder.takeProfitPct)})
            {' · '}ตัดขาดทุนถ้าปิดต่ำกว่า {money(plan.holder.cutBelow, currency)} ({signed(plan.holder.cutPct)})
          </>
        )}
      </p>
    </section>
  );
}

function FragmentRow({ index, price, move, rr }: { index: number; price: string; move: string; rr: number }) {
  return (
    <>
      <dt className="text-slate-400">เป้าขาย {index + 1}</dt>
      <dd className="text-right font-mono tabular-nums text-slate-100" data-testid={`sr-plan-target-${index + 1}`}>
        {price} <span className="text-slate-500">({move} · 1:{rr.toFixed(1)})</span>
      </dd>
    </>
  );
}

export default ZoneTradePlanCard;
