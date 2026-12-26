// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildZoneTradePlan, type SRZone } from '@/src/lib/analytics/supply-demand';
import { toSupplyDemandRow } from './SupportResistancePanel';
import { ZoneTradePlanCard } from './ZoneTradePlanCard';

const zone = (overrides: Partial<SRZone>): SRZone => ({
  id: 'z', role: 'supply', origin: 'supply', rank: 1, low: 136.78, high: 139.11, mid: 137.95, distancePct: 1,
  score: 0, strengthLabel: 'ปานกลาง', touches: 0, heldCount: 0, brokenCount: 0, pendingCount: 0, holdRatePct: null,
  lastTestedDate: null, createdDate: '2026-11-01T00:00:00.000Z', confluences: [], isFresh: false, isFlipped: false, mergedCount: 1, scoreBreakdown: [],
  ...overrides,
});
const ENTRY = zone({ id: 's1', role: 'demand', origin: 'demand', low: 132.4, high: 134.3, mid: 133.35, distancePct: -0.83, touches: 3, heldCount: 1, brokenCount: 2 });
const plan = buildZoneTradePlan([zone({ id: 'r1' }), zone({ id: 'r2', rank: 2, low: 144.85, high: 150.59 }), ENTRY], 135.43, 2);

let host: HTMLDivElement;
let root: Root;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const render = (extra: Partial<React.ComponentProps<typeof ZoneTradePlanCard>> = {}) => act(async () => root.render(
  <ZoneTradePlanCard plan={plan} currency="$" entryRow={toSupplyDemandRow(ENTRY, true)} {...extra} />,
));
const setCapital = (value: string) => act(async () => {
  const capital = at('sr-plan-capital') as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(capital, value);
  capital.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('opens with one caveat that carries the entry zone’s own record', async () => {
  await render();
  const caveats = host.querySelectorAll('[data-testid="sr-backtest-disclaimer"]');
  expect(caveats).toHaveLength(1);
  expect(at('sr-plan').firstElementChild).toBe(caveats[0]);
  for (const point of ['รับอยู่ 1 จาก 3 ครั้ง', 'ไม่ต่างจากสุ่ม', 'ไม่กำไรหลังหักต้นทุน', 'ไม่ใช่สัญญาณซื้อขาย']) expect(caveats[0].textContent).toContain(point);
  // Fees and a gap through the stop stay said, at the foot of the plan.
  expect(at('sr-plan-limits').textContent).toMatch(/กระโดดข้าม stop.*ค่าธรรมเนียม/);
});

it('never sets hold odds beside a stop: they count closes, a stop does not wait for one', async () => {
  await render({ entryRow: toSupplyDemandRow(ENTRY, true, 5) });
  expect(host.textContent).not.toContain('โอกาส');
  expect(at('sr-backtest-disclaimer').textContent).toMatch(/^ผลทดสอบย้อนหลัง.*ไม่กำไรหลังหักต้นทุน/);
});

it('lists four prices from the highest down, with reward-to-risk after each target', async () => {
  await render();
  expect([...host.querySelectorAll('dl > div')].map((row) => row.textContent)).toEqual([
    'เป้าขาย 2$144.85+7.86%RR 1:5.0', 'เป้าขาย 1$136.78+1.85%RR 1:1.2', 'จุดเข้า$134.30ขอบบนโซนรับ', 'ตัดขาดทุน$132.20-1.56%',
  ]);
  expect(at('sr-plan-rr')).toBeNull();
});

it('sizes the position from what may be lost', async () => {
  await render();
  // $1,000 at 1% allows $10 over a $2.10 stop: 4 whole shares, so $8.40 at risk.
  expect(at('sr-plan-size-result').textContent).toBe('ซื้อได้ 4 หุ้น ใช้ $537.20ถ้าโดน stop −$8.40ถ้าถึงเป้าแรก +$9.92');
  await setCapital('5000');
  expect(at('sr-plan-size-result').textContent).toContain('$48.30');
  await setCapital('100');
  expect(at('sr-plan-size-result').textContent).toBe('ซื้อไม่ได้แม้ 1 หุ้น: ทุนน้อยกว่าราคา 1 หุ้น ($134.30)');
});

it('speaks to a holder from what they paid, and to anyone else in general', async () => {
  await render();
  expect(at('sr-plan-holder').textContent).toContain('ถ้าถืออยู่แล้ว');
  await render({ position: { quantity: 10, averageCost: 120 } });
  expect(at('sr-plan-holder').textContent).toContain('หุ้นที่ถืออยู่ ต้นทุน $120.00');
  expect(at('sr-plan-holder').textContent).toContain('ขายที่ $136.78 กำไร $167.80');
});

it('gives the reason, and still the caveat, when there is no plan', async () => {
  await render({ plan: { status: 'no-target', reason: 'ไม่มีโซนต้านเหนือราคา' } });
  expect(at('sr-plan-unavailable').textContent).toContain('ไม่มีโซนต้านเหนือราคา');
  expect(at('sr-backtest-disclaimer')).not.toBeNull();
});
