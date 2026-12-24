// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyFinancials, FinancialsResult, PeriodValues, StatementPeriod } from '@/src/lib/financials/types';
import { PriceDisplayProvider, createPriceDisplay } from '../price-display';
import { FinancialsSection } from './FinancialsSection';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* A made-up company, used only here. */
const ENDS = ['03-31', '06-30', '09-30', '12-31'];
const quarter = (fiscalYear: number, fiscalQuarter: 1 | 2 | 3 | 4, values: PeriodValues): StatementPeriod =>
  ({ periodEnd: `${fiscalYear}-${ENDS[fiscalQuarter - 1]}`, fiscalYear, fiscalQuarter, values, derived: [] });
const quarters = [2024, 2025].flatMap((year) => ([1, 2, 3, 4] as const).map((q) => quarter(year, q, {
  revenue: (year === 2025 ? 12 : 10) * 1e9, netIncome: (year === 2025 ? 3 : 2) * 1e9, dilutedEps: year === 2025 ? 3 : 2, cash: 5e9, totalLiabilities: 7e9,
})));
const annual = [2024, 2025].map((year): StatementPeriod => ({
  periodEnd: `${year}-12-31`, fiscalYear: year, fiscalQuarter: null, derived: [],
  values: { revenue: (year === 2025 ? 48 : 40) * 1e9, netIncome: (year === 2025 ? 12 : 8) * 1e9, dilutedEps: year === 2025 ? 12 : 8 },
}));
const company = (over: Partial<CompanyFinancials> = {}): CompanyFinancials => ({
  symbol: 'TEST', companyName: 'Test Co', currency: 'USD', quarters, annual, splits: [], splitsVerified: true, foreignFiler: false,
  latestFiling: { form: '10-K', periodEnd: '2025-12-31', filedAt: '2026-02-15', url: 'https://www.sec.gov/test' },
  ttm: { periodEnd: '2025-12-31', revenue: 48e9, netIncome: 12e9, freeCashFlow: 9e9, dilutedEps: 12, epsMethod: 'full-year' },
  ...over,
});

let host: HTMLDivElement;
let root: Root;
const text = () => host.textContent ?? '';
const press = async (label: string) => {
  const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label));
  if (!button) throw new Error(`no button ${label}`);
  await act(async () => button.click());
};
const answer = (result: FinancialsResult) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: result })));
const show = async (props: Partial<React.ComponentProps<typeof FinancialsSection>> = {}) => {
  await act(async () => root.render(
    <FinancialsSection symbol="TEST" isFund={false} price={120} priceCurrency="USD" marketCapitalization={480e9} nextReport={null} now="2026-02-20T15:00:00Z" {...props} />,
  ));
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the financials tab', () => {
  it('reads from summary to source, with year-on-year changes', async () => {
    answer({ status: 'available', data: company() });
    await show({ nextReport: { date: '2026-04-23', daysAway: 62, confirmed: false } });
    expect(host.querySelector('[data-testid="financials-summary"]')?.textContent).toContain('รายได้ กำไร และอัตรากำไรเพิ่มขึ้น');
    const figures = host.querySelector('[data-testid="financials-key-figures"]')!.textContent!;
    expect(figures).toContain('12.00 พันล้าน USD');
    expect(figures).toContain('20.0%');
    expect(figures).toContain('จุด');
    expect(text()).toContain('10.0 เท่า'); // P/E 120 / 12, and P/S 480 / 48
    expect(text()).toContain('วันคาดการณ์');
    expect(text()).toContain('(SEC)');
  });

  it('switches both the chart and the tables between quarters and years', async () => {
    answer({ status: 'available', data: company() });
    await show();
    const bars = () => host.querySelectorAll('[data-testid="financials-chart"] button').length;
    expect(bars()).toBe(8);
    await press('รายปี');
    expect(bars()).toBe(2);
    expect(host.querySelectorAll('[data-testid="statement-income"] thead th')).toHaveLength(3);
    await press('รายไตรมาส');
    expect(bars()).toBe(8);
  });

  it('opens and closes a statement', async () => {
    answer({ status: 'available', data: company() });
    await show();
    const button = host.querySelector('[data-testid="statement-balance"] button')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await press('งบดุล');
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('says loss, never a negative P/E', async () => {
    answer({ status: 'available', data: company({ ttm: { periodEnd: '2025-12-31', revenue: 48e9, netIncome: -1e9, freeCashFlow: null, dilutedEps: -1, epsMethod: 'full-year' } }) });
    await show();
    expect(text()).toContain('P/Eขาดทุน');
    expect(text()).not.toContain('-120');
  });

  it('writes "no data" for what was not reported, never zero', async () => {
    const bare = [quarter(2025, 4, { revenue: 12e9, netIncome: 3e9 })];
    answer({ status: 'available', data: company({ quarters: bare, annual: [], ttm: null }) });
    await show({ marketCapitalization: null });
    expect(text()).toContain('EPS ปรับลดไม่มีข้อมูล');
    expect(text()).toContain('เงินสดไม่มีข้อมูล');
    expect(text()).toContain('ไม่ครบ 4 ไตรมาส');
    expect(text()).toContain('ประกาศงบครั้งถัดไป: ไม่มีข้อมูล');
  });

  it('tells a foreign filer’s reader what is missing, in the reported currency', async () => {
    answer({ status: 'available', data: company({ foreignFiler: true, currency: 'TWD', quarters: [], ttm: null }) });
    await show();
    expect(text()).toContain('หุ้นต่างชาติ');
    expect(text()).toContain('ไม่มีงบรายไตรมาส');
    expect(text()).toContain('48.00 พันล้าน TWD');
    expect([...host.querySelectorAll('button')].find((item) => item.textContent === 'รายไตรมาส')?.disabled).toBe(true);
  });

  it('explains a fund without asking for its accounts', async () => {
    answer({ status: 'unavailable', reason: 'no-statements' });
    await show({ isFund: true });
    expect(text()).toContain('ETF เป็นกองทุน');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps "nothing exists" apart from "could not load", and can retry', async () => {
    answer({ status: 'unavailable', reason: 'not-listed' });
    await show();
    expect(text()).toContain('ไม่ได้ยื่นงบต่อ SEC');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
    await show({ symbol: 'OTHER' });
    expect(text()).not.toContain('ไม่มีข้อมูล:');
    answer({ status: 'available', data: company({ symbol: 'OTHER' }) });
    await act(async () => host.querySelector('button')!.click());
    expect(host.querySelector('[data-testid="financials-chart"]')).not.toBeNull();
  });

  it('asks a signed-out reader to sign in, rather than reporting a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    await show();
    expect(text()).toContain('เข้าสู่ระบบเพื่อดูงบการเงิน');
    expect(text()).not.toContain('โหลดข้อมูลไม่สำเร็จ');
  });

  it('shows only the market value in baht; the accounts and ratios stay', async () => {
    answer({ status: 'available', data: company() });
    await act(async () => root.render(
      <PriceDisplayProvider value={createPriceDisplay('USD', 'THB', 30)}>
        <FinancialsSection symbol="TEST" isFund={false} price={120} priceCurrency="USD" marketCapitalization={480e9} nextReport={null} now="2026-02-20T15:00:00Z" />
      </PriceDisplayProvider>,
    ));
    expect(text()).toContain('14.40 ล้านล้าน THB');
    expect(text()).toContain('12.00 พันล้าน USD');
    expect(text()).toContain('10.0 เท่า');
  });

  it('dates a split only when its date is known', async () => {
    const splits = [{ date: '2024-08-28', ratio: 10 }];
    answer({ status: 'available', data: company({ splits, splitsVerified: false }) });
    await show();
    expect(text()).toContain('แตก 1 เป็น 10');
    expect(text()).not.toContain('28 ส.ค. 2567');
  });

  it('shows a loading state until the answer arrives', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await show();
    expect(text()).toContain('กำลังโหลดงบการเงิน');
  });
});
