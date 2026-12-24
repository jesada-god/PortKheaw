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

function summary(holdings: ReturnType<typeof holding>[], todayChangePercent: number | null = 0.2): PortfolioSummary {
  return {
    holdings,
    optionPositions: [],
    todayChange: todayChangePercent,
    todayChangePercent,
    totalGainPercent: 3,
  } as unknown as PortfolioSummary;
}

describe('Kheaw beside the portfolio — a sentence from real holdings', () => {
  it('names the biggest mover of the day, either way', () => {
    expect(portfolioKheawLine(summary([holding('NVDA', 1.2), holding('ASTS', -8.3)])))
      .toBe('วันนี้ ASTS ลงแรงสุด -8.30%');
    expect(portfolioKheawLine(summary([holding('NVDA', 4.1), holding('ASTS', -1)])))
      .toBe('วันนี้ NVDA ขึ้นแรงสุด +4.10%');
  });

  it('says the day is quiet rather than naming a 0.1% "mover"', () => {
    expect(portfolioKheawLine(summary([holding('NVDA', 0.1), holding('AAPL', -0.2)])))
      .toBe('วันนี้หุ้นในพอร์ตแทบไม่ขยับ');
  });

  it('skips holdings still waiting for a price, and says nothing when none have one', () => {
    expect(portfolioKheawLine(summary([holding('NVDA', null), holding('AAPL', -2)])))
      .toBe('วันนี้ AAPL ลงแรงสุด -2.00%');
    expect(portfolioKheawLine(summary([holding('NVDA', null)]))).toBeNull();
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
    expect(html).toContain('ASTS ลงแรงสุด');
    expect(html).toMatch(/text-\[var\(--negative\)\][^>]*>-8.30%</);
  });

  it('gives nothing away while balances are hidden', () => {
    const html = renderToStaticMarkup(
      <PortfolioKheaw summary={summary([holding('ASTS', -8.3)], -4)} visible={false} />,
    );
    expect(html).toContain('03_neutral.png');
    expect(html).not.toContain('ASTS');
    expect(html).not.toContain('05_loss_big');
    expect(html).toContain('data-mood="calm"');
  });
});

describe('Kheaw message as data', () => {
  it('keeps the move as a number beside the words and colours it from the value', () => {
    const html = renderToStaticMarkup(<PortfolioKheaw summary={summary([holding('NVDA', -2)], -1)} visible />);
    expect(html).toMatch(/text-\[var\(--negative\)\][^>]*>-2.00%</);
    expect(html).toContain('วันนี้ NVDA ลงแรงสุด');
  });

  it('a sold-out portfolio that still holds its result is not called empty', () => {
    const soldOut = { ...summary([]), totalGain: 200, totalGainPercent: 20, cashBalance: 1200 } as PortfolioSummary;
    expect(portfolioKheawLine(soldOut)).toBe('ขายหมดแล้ว เงินสดรอลงทุนรอบถัดไป');
  });
});
