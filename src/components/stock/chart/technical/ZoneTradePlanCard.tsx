'use client';

import { useId, useState } from 'react';
import { resultAt } from '@/src/lib/portfolio/cost-line';
import { sizeZonePosition, type PositionSize, type ZoneTradePlan } from '@/src/lib/analytics/supply-demand';
import { formatSignedPercent as signed } from '@/src/utils/format';
import { money } from './price-scale';
import { RESISTANCE_TEXT, SUPPORT_TEXT, zoneHistoryText, type SupplyDemandRow } from './SupportResistancePanel';
import { ZONE_BACKTEST_FINDING, ZONE_PLAN_LIMITS } from './zone-backtest';

const RISK_CHOICES = [0.5, 1, 2] as const;
const FIELD = 'h-11 w-full min-w-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--input-bg)] px-3 text-base tabular-nums text-[var(--text)]';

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
  /** The zone the plan enters at, for its own record of tests. */
  entryRow?: SupplyDemandRow | null;
  position?: HeldPosition | null;
}

/**
 * The zone trade plan: entry at Demand, stop below it, targets at the Supply
 * zones above, and a fixed-risk position size. It manages risk and does not raise
 * the odds; the backtest found no edge, and that is the first thing it says.
 */
export function ZoneTradePlanCard({ plan, currency, entryRow = null, position = null }: ZoneTradePlanCardProps) {
  const [capital, setCapital] = useState(1_000);
  const [riskPercent, setRiskPercent] = useState<number>(1);
  const capitalId = useId();
  const riskId = useId();
  // The odds count closes, while this plan's stop is hit within the day: quoted
  // here they would read as the trade's chance of surviving, so they are left out.
  const history = entryRow?.context && !entryRow.context.odds ? `โซนรับที่ใช้เข้า${zoneHistoryText(entryRow)} · ` : '';
  const warning = (
    <p className="text-sm leading-relaxed text-[var(--text-secondary)]" data-testid="sr-backtest-disclaimer">{history}{ZONE_BACKTEST_FINDING}</p>
  );

  if (plan.status !== 'ready') {
    return <div className="space-y-4" data-testid="sr-plan-unavailable">{warning}<p>{plan.reason}</p></div>;
  }

  const first = plan.targets[0];
  const size = sizeZonePosition(capital, riskPercent, plan.entry, plan.stop, first.price);

  return (
    <div className="space-y-[18px]" data-testid="sr-plan">
      {warning}

      <dl className="space-y-3">
        {plan.targets.slice(0, 2).map((target, index) => (
          <PriceRow
            key={target.zoneId}
            testId={`sr-plan-target-${index + 1}`}
            name={`เป้าขาย ${index + 1}`}
            price={money(target.price, currency)}
            change={signed(target.movePct)}
            tone={SUPPORT_TEXT}
            note={`RR 1:${target.rr.toFixed(1)}`}
          />
        )).reverse()}
        <PriceRow testId="sr-plan-entry" name="จุดเข้า" price={money(plan.entry, currency)} note={plan.entryMode === 'in-zone' ? 'อยู่ในโซนแล้ว' : 'ขอบบนโซนรับ'} />
        <PriceRow testId="sr-plan-stop" name="ตัดขาดทุน" price={money(plan.stop, currency)} change={signed(-plan.riskPct)} tone={RESISTANCE_TEXT} />
      </dl>

      <div className="space-y-3.5 rounded-xl bg-[var(--surface-elevated)] p-4" data-testid="sr-plan-size">
        <div className="grid grid-cols-2 gap-3 text-sm text-[var(--text-secondary)]">
          <label htmlFor={capitalId} className="min-w-0 space-y-1">
            <span className="block">ทุน ({currency.trim()})</span>
            <input
              id={capitalId}
              type="number"
              inputMode="decimal"
              min={1}
              step={100}
              value={Number.isFinite(capital) ? capital : ''}
              onChange={(event) => setCapital(Number(event.target.value))}
              className={FIELD}
              data-testid="sr-plan-capital"
            />
          </label>
          <label htmlFor={riskId} className="min-w-0 space-y-1">
            <span className="block">เสี่ยงต่อไม้</span>
            <select id={riskId} value={riskPercent} onChange={(event) => setRiskPercent(Number(event.target.value))} className={FIELD} data-testid="sr-plan-risk">
              {RISK_CHOICES.map((choice) => <option key={choice} value={choice}>{choice}%</option>)}
            </select>
          </label>
        </div>
        <div data-testid="sr-plan-size-result">
          {!size ? (
            <p className="text-sm text-[var(--text-secondary)]">กรอกทุนเพื่อคำนวณจำนวนหุ้น</p>
          ) : size.shares === 0 ? (
            <p className="text-sm">{zeroSharesReason(size, plan.entry, currency)}</p>
          ) : (
            <>
              <p className="text-xl font-semibold tabular-nums">ซื้อได้ {size.shares.toLocaleString('en-US')} หุ้น ใช้ {money(size.notional, currency)}</p>
              <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums text-[var(--text-secondary)]">
                <span>ถ้าโดน stop <span className={RESISTANCE_TEXT}>−{money(size.maxLoss, currency)}</span></span>
                <span>ถ้าถึงเป้าแรก <span className={SUPPORT_TEXT}>+{money(size.gainAtTarget, currency)}</span></span>
                {size.limitedBy === 'capital' && <span>จำกัดตามทุน</span>}
              </p>
            </>
          )}
        </div>
      </div>

      <div className="text-sm leading-relaxed text-[var(--text-secondary)]" data-testid="sr-plan-holder">
        {position ? (
          <>
            <b className="block font-medium text-[var(--text)]">หุ้นที่ถืออยู่ ต้นทุน {money(position.averageCost, currency)}</b>
            ขายที่ {money(plan.holder.takeProfit, currency)} {outcomeAt(plan.holder.takeProfit, position, currency)}
            {' · '}ตัดถ้าปิดต่ำกว่า {money(plan.holder.cutBelow, currency)} {outcomeAt(plan.holder.cutBelow, position, currency)}
          </>
        ) : (
          <>
            <b className="block font-medium text-[var(--text)]">ถ้าถืออยู่แล้ว</b>
            ทยอยขายที่ {money(plan.holder.takeProfit, currency)} ({signed(plan.holder.takeProfitPct)})
            {' · '}ตัดถ้าปิดต่ำกว่า {money(plan.holder.cutBelow, currency)} ({signed(plan.holder.cutPct)})
          </>
        )}
      </div>

      <p className="text-[13px] leading-relaxed text-[var(--text-muted)]" data-testid="sr-plan-limits">{ZONE_PLAN_LIMITS}</p>
    </div>
  );
}

function PriceRow({ testId, name, price, change, tone = '', note }: {
  testId: string;
  name: string;
  price: string;
  change?: string;
  tone?: string;
  note?: string;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_6rem] items-baseline gap-x-3" data-testid={testId}>
      <dt className="text-[var(--text-secondary)]">{name}</dt>
      <dd className="font-medium tabular-nums">{price}</dd>
      <dd className="text-right tabular-nums">
        {change && <span className={`block ${tone}`}>{change}</span>}
        {note && <span className="block text-[13px] text-[var(--text-muted)]">{note}</span>}
      </dd>
    </div>
  );
}

export default ZoneTradePlanCard;
