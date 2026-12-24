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
// Sheets are drawn outside the tab, so the whole page is read.
const text = () => document.body.textContent ?? '';
const press = async (label: string) => {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(label));
  if (!button) throw new Error(`no button ${label}`);
  await act(async () => button.click());
};
const reading = () => host.querySelector('[data-testid="financials-reading"]')!.textContent!;
const bars = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="financials-chart"] button')];
const dialog = () => document.querySelector('[role="dialog"]');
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
  window.history.replaceState(null, '');
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the financials tab', () => {
  it('opens on the latest revenue, with three closed answers and the source', async () => {
    answer({ status: 'available', data: company() });
    await show({ nextReport: { date: '2026-04-23', daysAway: 62, confirmed: false } });
    expect(reading()).toContain('ไตรมาส 4 ปีงบ 2025 (ล่าสุด)');
    expect(reading()).toContain('12.00 พันล้าน USD');
    expect(reading()).toContain('+20.0% จากปีก่อน');
    const rows = [...host.querySelectorAll('[aria-expanded]')];
    expect(rows.map((row) => row.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    expect(text()).toContain('10.0 เท่า (P/E)');
    expect(text()).toContain('งบครั้งถัดไป 23 เม.ย. 2569 (คาดการณ์)');
    expect(text()).toContain('ที่มา: 10-K ยื่น SEC 15 ก.พ. 2569');
    expect(host.querySelector('a[href="https://www.sec.gov/test"]')).not.toBeNull();
  });

  it('keeps the chosen quarter when the figure changes', async () => {
    answer({ status: 'available', data: company() });
    await show();
    expect(bars()).toHaveLength(8);
    await act(async () => bars()[4].click());
    expect(reading()).toContain('ไตรมาส 1 ปีงบ 2025');
    expect(reading()).not.toContain('ล่าสุด');
    await press('กำไรสุทธิ');
    expect(reading()).toContain('ไตรมาส 1 ปีงบ 2025');
    expect(reading()).toContain('+50.0% จากปีก่อน · EPS ปรับลด 3.00 USD');
    await press('อัตรากำไร');
    expect(reading()).toContain('25.0 %');
    expect(reading()).toContain('+5.0 จุด จากปีก่อน');
    expect(bars()[4].getAttribute('aria-pressed')).toBe('true');
    await act(async () => bars()[0].click());
    expect(reading()).toContain('ไม่มีข้อมูลปีก่อนให้เทียบ');
  });

  it('opens one answer at a time', async () => {
    answer({ status: 'available', data: company() });
    await show();
    await press('ฐานะการเงิน');
    expect(text()).toContain('กระแสเงินสดอิสระ 12 เดือน9.00 พันล้าน USD');
    expect(text()).toContain('หนี้สินรวมทุกประเภท7.00 พันล้าน USD');
    await press('ราคาหุ้นเทียบกำไร');
    expect(host.querySelectorAll('[aria-expanded="true"]')).toHaveLength(1);
    expect(text()).not.toContain('หนี้สินรวมทุกประเภท');
    expect(text()).toContain('ธุรกิจเดียวกัน');
  });

  it('shows what P/E was worked out from, and closes on Escape', async () => {
    answer({ status: 'available', data: company() });
    await show();
    await press('ราคาหุ้นเทียบกำไร');
    await press('P/E คิดยังไง');
    expect(dialog()?.textContent).toContain('120.00 USD');
    expect(dialog()?.textContent).toContain('12.00 USD');
    expect(dialog()?.textContent).toContain('EPS ปรับลดทั้งปีงบล่าสุด');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()).toBeNull();
  });

  it('holds the full statements on their own screen, which Back closes', async () => {
    answer({ status: 'available', data: company({ splits: [{ date: '2024-08-28', ratio: 10 }] }) });
    await show();
    await press('ดูงบฉบับเต็ม');
    expect(dialog()?.querySelectorAll('[data-testid^="statement-"]')).toHaveLength(3);
    expect(dialog()?.textContent).toContain('แตก 1 เป็น 10 (28 ส.ค. 2567)');
    expect(dialog()?.textContent).toContain('ดอลลาร์สหรัฐ (USD) ตามที่บริษัทรายงาน');
    const columns = () => dialog()!.querySelectorAll('[data-testid="statement-income"] thead th').length;
    expect(columns()).toBe(9);
    await press('รายปี');
    expect(columns()).toBe(3);
    const statement = dialog()!.querySelector<HTMLButtonElement>('[data-testid="statement-balance"] button')!;
    await act(async () => statement.click());
    expect(statement.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      const landed = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
      window.history.back();
      await landed;
    });
    expect(dialog()).toBeNull();
    expect(bars()).toHaveLength(8);
  });

  it('steps back once however often the close button is pressed', async () => {
    answer({ status: 'available', data: company() });
    await show();
    await press('ดูงบฉบับเต็ม');
    const back = vi.spyOn(window.history, 'back');
    const close = dialog()!.querySelector<HTMLButtonElement>('[aria-label="ปิดหน้าต่าง"]')!;
    await act(async () => {
      const landed = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
      close.click();
      close.click();
      await landed;
    });
    expect(back).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('says loss, never a negative P/E', async () => {
    answer({ status: 'available', data: company({ ttm: { periodEnd: '2025-12-31', revenue: 48e9, netIncome: -1e9, freeCashFlow: null, dilutedEps: -1, epsMethod: 'full-year' } }) });
    await show();
    expect(text()).toContain('คิด P/E ไม่ได้ เพราะยังขาดทุน');
    expect(text()).not.toContain('-120');
  });

  it('writes "no data" for what was not reported, never zero', async () => {
    const bare = [quarter(2025, 4, { revenue: 12e9 })];
    answer({ status: 'available', data: company({ quarters: bare, annual: [], ttm: null }) });
    await show({ marketCapitalization: null });
    expect(bars()).toHaveLength(1);
    await press('กำไรสุทธิ');
    expect(reading()).toContain('ไม่มีข้อมูล');
    expect(reading()).not.toContain('EPS');
    expect(text()).toContain('ฐานะการเงิน ไม่มีข้อมูล');
    expect(text()).toContain('ไม่ครบ 4 ไตรมาส');
    expect(text()).toContain('งบครั้งถัดไป: ไม่มีข้อมูล');
    expect(text()).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('reads a foreign filer by year, in the reported currency', async () => {
    answer({ status: 'available', data: company({ foreignFiler: true, currency: 'TWD', quarters: [], ttm: null }) });
    await show();
    expect(text()).toContain('ไม่มีงบรายไตรมาส');
    expect(reading()).toContain('ปีงบ 2025 (ล่าสุด)');
    expect(reading()).toContain('48.00 พันล้าน TWD');
    await press('ดูงบฉบับเต็ม');
    expect([...dialog()!.querySelectorAll('button')].find((item) => item.textContent === 'รายไตรมาส')?.disabled).toBe(true);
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
    await press('ราคาหุ้นเทียบกำไร');
    expect(text()).toContain('14.40 ล้านล้าน THB');
    expect(text()).toContain('12.00 พันล้าน USD');
    expect(text()).toContain('10.0 เท่า');
  });

  it('dates a split only when its date is known', async () => {
    const splits = [{ date: '2024-08-28', ratio: 10 }];
    answer({ status: 'available', data: company({ splits, splitsVerified: false }) });
    await show();
    await press('ดูงบฉบับเต็ม');
    expect(text()).toContain('แตก 1 เป็น 10');
    expect(text()).not.toContain('28 ส.ค. 2567');
  });

  it('shows a loading state until the answer arrives', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await show();
    expect(text()).toContain('กำลังโหลดงบการเงิน');
  });
});
