import { describe, expect, it } from 'vitest';
import { portfolioMoodState } from './PortfolioMoodKheaw';
import type { HoldingSummary, PortfolioSummary } from '@/src/lib/portfolio/types';

const holding = { symbol: 'AAPL', quantity: 1, marketValue: 100, todayChange: 1 } as HoldingSummary;
function summary(values: Partial<PortfolioSummary>): PortfolioSummary {
  return {
    holdings: [holding], cashBalance: 0, marketValue: 100, costBasis: 90, realizedGain: 0, unrealizedGain: 10,
    totalValue: 100, equityMarketValue: 100, optionsMarketValue: 0, optionRemainingCost: 0,
    netDepositedCapital: 90, netTransferredCapital: 0, totalGain: 10, totalGainPercent: 11.1,
    todayChange: 1, todayChangePercent: 1, todayChangeAsOf: null, todayChangeSource: 'live',
    optionPositions: [], hasMissingPrices: false, ...values,
  } as PortfolioSummary;
}

describe('น้องเขียวตามอารมณ์พอร์ต', () => {
  it('reads the portfolio’s own result, whatever today did', () => {
    expect(portfolioMoodState(summary({ totalGainPercent: 1, todayChangePercent: -5 })).mood).toBe('gain');
    expect(portfolioMoodState(summary({ totalGainPercent: -5, todayChangePercent: 5 })).mood).toBe('loss');
  });

  it('celebrates a big total return', () => {
    expect(portfolioMoodState(summary({ totalGainPercent: 120 })).specialEvent).toBe('gainOver100');
  });

  it('shows the laptop for an empty portfolio', () => {
    expect(portfolioMoodState(summary({ holdings: [], totalGain: 0, cashBalance: 0 })).emptyPortfolio).toBe(true);
  });

  it('keeps the mood of a sold-out portfolio that still holds its result', () => {
    const state = portfolioMoodState(summary({ holdings: [], cashBalance: 1200, totalGain: 200, totalGainPercent: 20, todayChange: 0, todayChangePercent: 0 }));
    expect(state.emptyPortfolio).toBeFalsy();
    expect(state.mood).toBe('strongGain');
  });
});
