// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOARD_INSTRUMENTS } from '@/src/lib/market-overview/board-catalog';
import { TEST_NOW, testBoard } from '@/src/test/market-board';
import { MarketPanel } from './MarketPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

describe('a market page', () => {
  it('has a price, a chart, both ranges and an explanation for every market', () => {
    const board = testBoard();
    for (const market of BOARD_INSTRUMENTS) {
      act(() => root.render(<MarketPanel key={market.key} item={board.items[market.key]!} now={TEST_NOW} showPrice />));
      expect(byId('board-chart'), market.key).not.toBeNull();
      expect(byId('market-panel-day')!.textContent, market.key).toMatch(/\d/);
      expect(byId('market-panel-year')!.textContent, market.key).toMatch(/\d/);
      for (const sentence of market.about) expect(container.textContent).toContain(sentence);
      expect(container.textContent, market.key).not.toMatch(/P\/E|มูลค่าตลาด|งบการเงิน/);
    }
  });

  it('names the close the number is measured against, on every range', () => {
    act(() => root.render(<MarketPanel item={testBoard().items.SPX!} now={TEST_NOW} showPrice />));
    expect(byId('market-panel-change')!.textContent).toBe('+0.58%');
    expect(container.textContent).toContain('เทียบราคาปิดวันก่อน (22 ธ.ค.)');
    act(() => { (byId('market-range-1Y') as HTMLButtonElement).click(); });
    expect(byId('market-panel-change')!.textContent).toBe('+11.11%');
    expect(container.textContent).toContain('เทียบราคาปิดเมื่อ 23 ธ.ค. 2568');
  });

  it('says why there is no percentage instead of printing zero', () => {
    const item = testBoard().items.SILVER!;
    act(() => root.render(<MarketPanel item={{ ...item, series: { ...item.series, '1D': null } }} now={TEST_NOW} />));
    expect(container.textContent).toContain('ยังไม่มีราคาปิดวันก่อนที่ยืนยันได้ จึงไม่แสดงเปอร์เซ็นต์');
    expect(container.textContent).not.toContain('0.00%');
  });

  it('states the time, the delay and whether the market is open', () => {
    act(() => root.render(<MarketPanel item={{ ...testBoard().items.VIX!, delayMinutes: 15 }} now={TEST_NOW} />));
    expect(byId('market-panel-status')!.textContent).toBe('ราคาเมื่อ 02:30 น. · ช้าประมาณ 15 นาที · ตลาดเปิด');
  });
});
