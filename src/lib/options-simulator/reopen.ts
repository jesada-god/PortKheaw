import { US_EQUITY_TIMEZONE, zonedParts } from '@/src/lib/market-data/session';
import { usSessionCloseMinute } from '@/src/lib/market-data/us-market-calendar';
import { calendarDaysBetween, clampTargetDate, todayCalendarDate } from './calendar-date';
import type { LatestQuote } from './latest-quote';
import type { SimulationWorkspace } from './types';

/*
  A simulation kept for weeks still carries the day and the share price it was
  made with. These are the rules for opening it again as of today. The premium
  paid and the volatility stay as they were saved, and nothing is written back
  until the reader saves.
*/

export interface MarketClock {
  /** The calendar day in New York, where the contracts trade and expire. */
  today: string;
  /** Regular trading for that day is over. */
  closed: boolean;
}

/** `last-day`: still trading, but the model needs at least one day left to value. */
export type ContractLife = 'open' | 'last-day' | 'expired';

export function marketClock(now: Date = new Date()): MarketClock {
  const today = todayCalendarDate(now);
  const { hour, minute } = zonedParts(now, US_EQUITY_TIMEZONE);
  return { today, closed: hour * 60 + minute >= usSessionCloseMinute(today) };
}

/** Before the clock is known (the prerendered first paint) a contract counts as open. */
export function contractLife(expiration: string, { today, closed }: MarketClock): ContractLife {
  if (!today || !expiration || expiration > today) return 'open';
  return expiration < today || closed ? 'expired' : 'last-day';
}

/** The most final state among the contracts; one expired leg stops the whole position being valued. */
export function positionLife(legs: ReadonlyArray<{ expiration: string }>, clock: MarketClock): ContractLife {
  const lives = legs.map((leg) => contractLife(leg.expiration, clock));
  return lives.includes('expired') ? 'expired' : lives.includes('last-day') ? 'last-day' : 'open';
}

/** Counts from today rather than from the day it was saved. A position with an ended contract is left as saved. */
export function bringToToday(workspace: SimulationWorkspace, today: string): SimulationWorkspace {
  const earliest = workspace.legs.map((leg) => leg.expiration).filter(Boolean).sort()[0];
  if (!today || !earliest || earliest <= today || !workspace.valuationDate || workspace.valuationDate >= today) return workspace;
  const scenarios = workspace.scenarios.map((scenario) => ({ ...scenario, valuationDate: clampTargetDate(scenario.valuationDate, today, earliest, today) }));
  const horizonDays = Math.max(1, calendarDaysBetween(today, scenarios[0]?.valuationDate ?? earliest));
  return {
    ...workspace,
    valuationDate: today,
    scenarios,
    monteCarlo: { ...workspace.monteCarlo, horizonDays, steps: Math.min(workspace.monteCarlo.steps, horizonDays) },
  };
}

/** A target the reader chose is kept; one still sitting on the old price moves with it. */
export function withLatestPrice(workspace: SimulationWorkspace, quote: LatestQuote): SimulationWorkspace {
  const { price } = quote;
  if (!price) return workspace;
  return {
    ...workspace,
    underlyingPrice: price,
    dataStatus: quote.status,
    dataTimestamp: quote.asOf,
    scenarios: workspace.scenarios.map((scenario, index) => index === 0 && scenario.targetPrice === workspace.underlyingPrice ? { ...scenario, targetPrice: price } : scenario),
  };
}
