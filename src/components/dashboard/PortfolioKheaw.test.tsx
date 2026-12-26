import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}));

import { PortfolioKheaw, portfolioKheawLine } from './PortfolioKheaw';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';

function holding(symbol: string, todayChangePercent: number | null) {
  return { symbol, marketValue: 100, todayChange: todayChangePercent, todayChangePercent };
}

function summary(holdings: ReturnType<typeof holding>[], totalGainPercent = 3): PortfolioSummary {
  return {
    holdings,
    optionPositions: [],
    todayChange: 0.2,
    todayChangePercent: 0.2,
    totalGainPercent,
  } as unknown as PortfolioSummary;
}

describe('Kheaw beside the portfolio — how the portfolio is doing', () => {
  it('speaks for the portfolio, not for the share that moved most today', () => {
    const line = portfolioKheawLine(summary([holding('NVDA', 1.2), holding('ASTS', -8.3)], 4));
    expect(line).toBe('วาสนาผู้ใดหนอออ!');
    expect(line).not.toContain('ASTS');
  });

  it('invites the first holding on an empty portfolio', () => {
    expect(portfolioKheawLine(summary([]))).toContain('เพิ่มหุ้นตัวแรก');
  });

  it('wears the mood sticker when balances are shown', () => {
    const html = renderToStaticMarkup(
      <PortfolioKheaw summary={summary([holding('ASTS', -8.3)], -4)} visible />,
    );
    expect(html).toContain('05_loss_big.png');
    expect(html).toContain('data-mood="down"');
    expect(html).toContain('จะวูบของแทร่');
  });

  it('gives nothing away while balances are hidden', () => {
    const html = renderToStaticMarkup(
      <PortfolioKheaw summary={summary([holding('ASTS', -8.3)], -4)} visible={false} />,
    );
    expect(html).toContain('03_neutral.png');
    expect(html).not.toContain('จะวูบของแทร่');
    expect(html).not.toContain('05_loss_big');
    expect(html).toContain('data-mood="calm"');
  });
});

describe('Kheaw after everything is sold', () => {
  it('a sold-out portfolio that still holds its result is not called empty', () => {
    const soldOut = { ...summary([]), totalGain: 200, totalGainPercent: 20, cashBalance: 1200 } as PortfolioSummary;
    expect(portfolioKheawLine(soldOut)).toBe('ขายหมดแล้ว เงินสดรอลงทุนรอบถัดไป');
  });
});
