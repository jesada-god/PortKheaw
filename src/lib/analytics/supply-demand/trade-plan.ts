/**
 * A long trade plan read off the displayed Supply/Demand zones.
 *
 * What it is: discipline, written down before the trade — where to buy, where
 * the idea is proven wrong, where the first supply sits, whether that distance
 * pays for the risk, and how many shares a fixed risk budget allows.
 *
 * What it is not: a signal. The walk-forward backtest behind this panel
 * (scripts/sr-zone-backtest.ts, scripts/ds-zone-backtest.ts) found that entering
 * at Demand and exiting at the next Supply did no better than random entries
 * with the same bracket. A plan cannot raise the odds; it caps the damage when
 * the odds go the other way, and it refuses trades whose reward is too small for
 * their risk. Every figure is derived from zones and the accepted price only.
 *
 * Geometry (long only):
 *   entry  — price already inside a demand-origin zone → the current price;
 *            otherwise a limit at the top (proximal edge) of the nearest demand.
 *   stop   — the bottom of that zone minus `stopBufferAtr` × ATR: below the box,
 *            not at its edge, where ordinary noise would take it out.
 *   target — the bottom (front edge) of each supply zone above the entry, the
 *            nearest first: the first place sellers are expected, not the last.
 *   RR     — (target − entry) ÷ (entry − stop). Below `minRr` the plan says no.
 */

import type { SRZone } from './types';

export interface ZoneTradePlanOptions {
  /** Stop distance below the demand zone, in ATR. */
  stopBufferAtr?: number;
  /** Reward-to-risk to the first target below which the plan advises against entry. */
  minRr?: number;
}

export const ZONE_PLAN_DEFAULTS = { stopBufferAtr: 0.1, minRr: 2 } as const;

export interface ZonePlanTarget {
  zoneId: string;
  price: number;
  /** Reward-to-risk from the entry. */
  rr: number;
  /** % from the entry. */
  movePct: number;
}

export type ZoneTradePlan =
  | {
    status: 'ready';
    entryMode: 'limit' | 'in-zone';
    entryZoneId: string;
    entryZone: { low: number; high: number };
    entry: number;
    stop: number;
    /** Stop distance as % of the entry. */
    riskPct: number;
    /** Nearest first, at most two. */
    targets: ZonePlanTarget[];
    /** RR to the first target. */
    rr: number;
    meetsMinRr: boolean;
    minRr: number;
    /** For a reader already holding: where to take profit and where to cut. */
    holder: { takeProfit: number; takeProfitPct: number; cutBelow: number; cutPct: number };
  }
  | { status: 'no-demand' | 'no-target'; reason: string };

const isDemandLike = (zone: SRZone) => zone.role === 'demand' || (zone.role === 'active' && zone.origin === 'demand');
const isSupplyLike = (zone: SRZone) => zone.role === 'supply' || (zone.role === 'active' && zone.origin === 'supply');

export function buildZoneTradePlan(
  zones: readonly SRZone[],
  price: number,
  atr: number,
  options: ZoneTradePlanOptions = {},
): ZoneTradePlan {
  const { stopBufferAtr, minRr } = { ...ZONE_PLAN_DEFAULTS, ...options };
  if (!(price > 0) || !(atr > 0)) return { status: 'no-demand', reason: 'ยังไม่มีราคาหรือ ATR ที่ใช้คำนวณแผนได้' };

  const active = zones.find((zone) => zone.role === 'active' && zone.origin === 'demand') ?? null;
  const nearestDemand = zones
    .filter((zone) => zone.role === 'demand' && zone.high < price)
    .sort((a, b) => b.high - a.high)[0] ?? null;
  const entryZone = active ?? nearestDemand;
  if (!entryZone) return { status: 'no-demand', reason: 'ไม่มีโซนรับใต้ราคาในช่วงที่แสดง จึงไม่มีจุดเข้าและจุดตัดขาดทุนที่อ้างอิงได้' };

  const entryMode = active ? 'in-zone' as const : 'limit' as const;
  const entry = active ? price : entryZone.high;
  const stop = entryZone.low - stopBufferAtr * atr;
  const risk = entry - stop;
  if (!(risk > 0)) return { status: 'no-demand', reason: 'จุดเข้าและจุดตัดขาดทุนชนกัน คำนวณแผนไม่ได้' };

  const targets = zones
    .filter((zone) => isSupplyLike(zone) && zone.low > entry)
    .sort((a, b) => a.low - b.low)
    .slice(0, 2)
    .map((zone): ZonePlanTarget => ({
      zoneId: zone.id,
      price: zone.low,
      rr: (zone.low - entry) / risk,
      movePct: ((zone.low - entry) / entry) * 100,
    }));
  if (targets.length === 0) {
    return { status: 'no-target', reason: 'ไม่มีโซนต้านเหนือจุดเข้าในช่วงที่แสดง จึงไม่มีเป้าขายที่อ้างอิงได้ — ขยายช่วงกราฟหรือใช้ RR คงที่แทน' };
  }

  // Holder view, from the current price: the first supply above it, and the
  // demand that has to hold beneath it.
  const holderTarget = zones.filter((zone) => isSupplyLike(zone) && zone.low > price).sort((a, b) => a.low - b.low)[0];
  const holderFloor = zones.filter((zone) => isDemandLike(zone) && zone.low < price).sort((a, b) => b.low - a.low)[0] ?? entryZone;
  const takeProfit = holderTarget?.low ?? targets[0].price;
  const cutBelow = holderFloor.low - stopBufferAtr * atr;

  return {
    status: 'ready',
    entryMode,
    entryZoneId: entryZone.id,
    entryZone: { low: entryZone.low, high: entryZone.high },
    entry,
    stop,
    riskPct: (risk / entry) * 100,
    targets,
    rr: targets[0].rr,
    meetsMinRr: targets[0].rr >= minRr,
    minRr,
    holder: {
      takeProfit,
      takeProfitPct: ((takeProfit - price) / price) * 100,
      cutBelow,
      cutPct: ((cutBelow - price) / price) * 100,
    },
  };
}

export interface PositionSize {
  /** Whole shares only: what is shown is what every other figure is computed from. */
  shares: number;
  notional: number;
  /** Loss if the stop fills exactly; a gap can exceed it. */
  maxLoss: number;
  /** Gain at the first target, before fees. */
  gainAtTarget: number;
  /** What stopped the size from being larger. Names the reason when `shares` is 0. */
  limitedBy: 'risk' | 'capital';
  /** Money the reader allowed this trade to lose. */
  riskBudget: number;
  riskPerShare: number;
}

/** Rounds down, forgiving the float error that would turn an exact 4 into 3.9999. */
const wholeShares = (value: number) => Math.floor(value + 1e-9);

/** Fixed-fractional sizing: risk `riskPercent` of `capital` between entry and stop. */
export function sizeZonePosition(capital: number, riskPercent: number, entry: number, stop: number, target: number): PositionSize | null {
  const riskPerShare = entry - stop;
  if (!(capital > 0) || !(riskPercent > 0) || !(riskPerShare > 0) || !(entry > 0)) return null;
  const riskBudget = (capital * riskPercent) / 100;
  const byRisk = wholeShares(riskBudget / riskPerShare);
  const byCapital = wholeShares(capital / entry);
  const shares = Math.min(byRisk, byCapital);
  return {
    shares,
    notional: shares * entry,
    maxLoss: shares * riskPerShare,
    gainAtTarget: shares * (target - entry),
    // Too little money for one share is the plainer reason when both apply.
    limitedBy: byCapital === 0 || byCapital < byRisk ? 'capital' : 'risk',
    riskBudget,
    riskPerShare,
  };
}
