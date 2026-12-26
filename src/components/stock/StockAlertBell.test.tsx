// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countActiveAlerts } from '@/src/lib/stock-context/alert-count';
import { STOCK_ALERTS_CHANGED } from '@/src/lib/stock-context/alerts-changed';
import { StockAlertBell } from './StockAlertBell';

vi.mock('server-only', () => ({}));
vi.stubGlobal('React', React);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const bell = () => container.querySelector('[data-testid="stock-alert-bell"]')!;
const render = (active: number | null) => act(async () => root.render(<StockAlertBell symbol="NVDA" active={active} />));
const change = (symbol: string, delta: number) => act(async () => {
  window.dispatchEvent(new CustomEvent(STOCK_ALERTS_CHANGED, { detail: { symbol, delta } }));
});

describe('the bell on a stock page', () => {
  it('says how many alerts are on and leads to them', async () => {
    await render(1);
    expect(bell().getAttribute('aria-label')).toBe('การแจ้งเตือนของ NVDA เปิดอยู่ 1 รายการ');
    expect(bell().getAttribute('href')).toBe('/alerts?symbol=NVDA');
    expect(bell().querySelector('svg')?.getAttribute('fill')).toBe('currentColor');
  });

  it('claims neither when the alerts could not be read', async () => {
    await render(null);
    expect(bell().getAttribute('aria-label')).toBe('การแจ้งเตือนของ NVDA');
    expect(bell().querySelector('svg')?.getAttribute('fill')).toBe('none');
  });

  it('follows an alert switched on or off from the chart, for this stock only', async () => {
    await render(0);
    expect(bell().getAttribute('aria-label')).toBe('ตั้งการแจ้งเตือน NVDA');
    await change('AAPL', 1);
    expect(bell().getAttribute('aria-label')).toBe('ตั้งการแจ้งเตือน NVDA');
    await change('NVDA', 1);
    expect(bell().getAttribute('aria-label')).toContain('เปิดอยู่ 1 รายการ');
    await change('NVDA', -1);
    expect(bell().getAttribute('aria-label')).toBe('ตั้งการแจ้งเตือน NVDA');
  });

  it('counts every kind of alert, but only this stock and only those switched on', () => {
    expect(countActiveAlerts('BRK-B', [
      { symbol: 'BRK.B', enabled: true }, { symbol: 'BRK-B', enabled: false }, { symbol: 'NVDA', enabled: true },
    ])).toBe(1);
  });
});
