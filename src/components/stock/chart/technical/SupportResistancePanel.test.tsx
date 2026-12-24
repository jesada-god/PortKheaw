// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZoneTradePlan, type SRZone } from '@/src/lib/analytics/supply-demand';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { SupportResistancePanel, toSupplyDemandRow, zoneAlertText, zoneStatisticsText } from './SupportResistancePanel';

function zone(overrides: Partial<SRZone>): SRZone {
  return {
    id: 'z', role: 'supply', origin: 'supply', rank: 1, low: 144.85, high: 150.59, mid: 147.72, distancePct: 6.96,
    score: 82, strengthLabel: 'แข็งแรงมาก', touches: 7, heldCount: 5, brokenCount: 2, pendingCount: 0, holdRatePct: 71.4,
    lastTestedDate: '2026-12-03T00:00:00.000Z', createdDate: '2026-11-01T00:00:00.000Z',
    confluences: ['OB', 'FVG', 'VPVR_HVN'], isFresh: false, isFlipped: false, mergedCount: 3,
    scoreBreakdown: [{ id: 'base', label: 'คะแนนฐาน', points: 30 }],
    ...overrides,
  };
}

/** The NVDA example: a supply zone, a flipped support now overhead, and a fresh demand below. */
const ZONES: SRZone[] = [
  zone({ id: 'r2', rank: 2 }),
  zone({
    id: 'r1', rank: 1, origin: 'demand', low: 136.78, high: 139.11, mid: 137.95, distancePct: 1, score: 64,
    strengthLabel: 'ปานกลาง', touches: 6, heldCount: 3, brokenCount: 3, holdRatePct: 50, isFlipped: true,
    confluences: ['FLIP'], mergedCount: 1, lastTestedDate: '2026-12-09T00:00:00.000Z',
  }),
  zone({
    id: 's1', role: 'demand', origin: 'demand', rank: 1, low: 132.4, high: 134.3, mid: 133.35, distancePct: -0.83,
    score: 74, strengthLabel: 'แข็งแรง', touches: 0, heldCount: 0, brokenCount: 0, holdRatePct: null,
    lastTestedDate: null, confluences: ['MAX_PAIN'], isFresh: true, mergedCount: 1,
  }),
];

function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  return {
    host,
    render: (node: React.ReactNode) => act(async () => root.render(
      <EntitlementProvider tier="elite" authenticated trialOffer="used">{node}</EntitlementProvider>,
    )),
    unmount: () => act(async () => root.unmount()),
  };
}

function panel(contextEntitled: boolean, extra: Partial<React.ComponentProps<typeof SupportResistancePanel>> = {}) {
  return (
    <SupportResistancePanel
      rows={ZONES.map((item) => toSupplyDemandRow(item, contextEntitled))}
      acceptedPrice={135.43}
      atr={2}
      priceLabel="header"
      basisLabel="D1"
      unavailableReason={null}
      methodology="method"
      currency="$"
      contextEntitled={contextEntitled}
      {...extra}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('SupportResistancePanel — Supply / Demand zones', () => {
  it('renders the new heading, ranges, statistics and tags top → price → bottom, with no strength score', async () => {
    const view = mount();
    await view.render(panel(true));
    const { host } = view;
    expect(host.textContent).toContain('โซนรับ–ต้าน');

    const ids = [...host.querySelectorAll<HTMLElement>('ol > li[data-testid]')].map((node) => node.dataset.testid);
    expect(ids).toEqual(['sr-zone-supply-2', 'sr-zone-supply-1', 'sr-current-price', 'sr-zone-demand-1']);

    expect(host.querySelector('[data-testid="sr-zone-supply-2-range"]')?.textContent).toBe('$144.85 – $150.59');
    // The 0–100 score showed no edge in the backtest, so it is never rendered.
    expect(host.querySelector('[data-testid$="-score"]')).toBeNull();
    expect(host.textContent).not.toMatch(/\/100|แข็งแรง/);
    expect(host.querySelector('[data-testid="sr-backtest-disclaimer"]')?.textContent).toContain('ไม่ใช่สัญญาณซื้อขาย');
    expect(host.querySelector('[data-testid="sr-zone-supply-2-summary"]')?.textContent).toBe('ชน 7 ครั้ง · ต้านอยู่ 5 (71%) · ทะลุ 2 · ล่าสุด 3 ธ.ค. 2569');
    expect(host.querySelector('[data-testid="sr-zone-supply-2-tags"]')?.textContent).toContain('Order Block');
    expect(host.querySelector('[data-testid="sr-zone-supply-2-tags"]')?.textContent).toContain('ยุบรวม 3 โซน');

    const flip = host.querySelector('[data-testid="sr-zone-supply-1"]')!;
    expect(flip.textContent).toContain('โซนต้านที่ 1');
    // One Thai phrase for a flipped zone, once: no Flip Zone, no Broken Support.
    expect(flip.textContent!.match(/เคยเป็นแนวรับ/g)).toHaveLength(1);
    expect(flip.textContent).not.toMatch(/Flip|Broken/);
    expect(flip.textContent).toContain('+1.00%');
    expect(host.querySelector('[data-testid="sr-zone-supply-1-summary"]')?.textContent).toMatch(/^ชน 6 ครั้ง · ต้านอยู่ 3 \(50%\)/);

    const demand = host.querySelector('[data-testid="sr-zone-demand-1"]')!;
    expect(demand.textContent).toContain('โซนรับที่ 1');
    expect(demand.textContent).toContain('-0.83%');
    expect(host.querySelector('[data-testid="sr-zone-demand-1-summary"]')?.textContent).toBe('ยังไม่ถูกทดสอบหลังเกิดโซน');
    expect(host.querySelector('[data-testid="sr-zone-demand-1-tags"]')?.textContent).toContain('ใกล้ Max Pain');

    expect(host.querySelector('[data-testid="sr-nearest"]')?.textContent)
      .toBe('ใกล้โซนรับที่ 1 $132.40 – $134.30 · ห่าง -0.83%');
    // No decorative emoji and no coloured card edge.
    expect(host.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(host.innerHTML).not.toContain('border-l');
    await view.unmount();
  });

  it('counts instead of quoting a rate until five tests have finished', () => {
    const text = (overrides: Partial<SRZone>) => zoneStatisticsText(toSupplyDemandRow(zone({ role: 'demand', origin: 'demand', ...overrides }), true));
    const lastTestedDate = '2026-12-16T14:30:00.000Z';
    expect(text({ touches: 2, heldCount: 2, brokenCount: 0, holdRatePct: 100, lastTestedDate }))
      .toBe('รับอยู่ 2 จาก 2 ครั้ง · หลุด 0 · ล่าสุด 16 ธ.ค. 2569');
    // Five touches, but the fifth has not played out: four are finished.
    expect(text({ touches: 5, heldCount: 3, brokenCount: 1, pendingCount: 1, holdRatePct: 75, lastTestedDate }))
      .toBe('รับอยู่ 3 จาก 4 ครั้ง · หลุด 1 · กำลังทดสอบอยู่ · ล่าสุด 16 ธ.ค. 2569');
    expect(text({ touches: 1, heldCount: 0, brokenCount: 0, pendingCount: 1, holdRatePct: null, lastTestedDate }))
      .toBe('กำลังทดสอบอยู่ · ล่าสุด 16 ธ.ค. 2569');
    expect(text({ touches: 5, heldCount: 3, brokenCount: 2, holdRatePct: 60, lastTestedDate })).toContain('รับอยู่ 3 (60%)');
  });

  it('never names a zone above the price as support in the alert', () => {
    const rows = [ZONES[1]].map((item) => toSupplyDemandRow(item, true));
    expect(zoneAlertText(rows, '$', 135.43, 2)).toBe('ใกล้โซนต้านที่ 1 $136.78 – $139.11 · ห่าง +1.00%');
    const active = [zone({ id: 'a', role: 'active', origin: 'demand', low: 133.37, high: 136.2, distancePct: 0 })]
      .map((item) => toSupplyDemandRow(item, true));
    expect(zoneAlertText(active, '$', 135.43, 2)).toBe('ราคาอยู่ในโซนรับ $133.37 – $136.20');
  });

  it('mentions the nearest zone only within one ATR of its edge', () => {
    const rows = ZONES.map((item) => toSupplyDemandRow(item, true));
    // Demand top 134.30 is 1.13 below, supply bottom 136.78 is 1.35 above.
    expect(zoneAlertText(rows, '$', 135.43, 1.14)).toContain('โซนรับที่ 1');
    expect(zoneAlertText(rows, '$', 135.43, 1.12)).toBeNull();
    expect(zoneAlertText(rows, '$', 135.43, null)).toBeNull();
  });

  it('marks a zone that failed most of its tests, and explains the paler card', async () => {
    const view = mount();
    const weak = zone({ id: 'w', role: 'demand', origin: 'demand', touches: 3, heldCount: 1, brokenCount: 2 });
    await view.render(panel(true, { rows: [toSupplyDemandRow(weak, true)] }));
    expect(view.host.querySelector<HTMLElement>('[data-testid="sr-zone-demand-1"]')?.dataset.weak).toBe('true');
    expect(view.host.textContent).toContain('โซนสีจางคือ');
    await view.render(panel(true));
    expect(view.host.querySelector('[data-weak="true"]')).toBeNull();
    expect(view.host.textContent).not.toContain('โซนสีจางคือ');
    await view.unmount();
  });

  it('toggles the chart highlight when a card is clicked, but not from its detail button', async () => {
    const onSelectZone = vi.fn();
    const view = mount();
    await view.render(panel(true, { onSelectZone, highlightedId: null }));
    const card = view.host.querySelector<HTMLElement>('[data-testid="sr-zone-supply-2"]')!;
    await act(async () => card.click());
    expect(onSelectZone).toHaveBeenLastCalledWith('r2');

    const detail = view.host.querySelector<HTMLButtonElement>('button[aria-label="ดูรายละเอียด โซนต้านที่ 2"]')!;
    await act(async () => detail.click());
    expect(onSelectZone).toHaveBeenCalledTimes(1);
    const dialog = view.host.querySelector('[role="dialog"]')?.textContent;
    expect(dialog).toContain('ชนทั้งหมด');
    expect(dialog).toContain('ไม่ใช่โอกาสที่จะรับ/ต้านได้ในครั้งหน้า');
    expect(dialog).not.toMatch(/\/100|คะแนน/);

    await view.render(panel(true, { onSelectZone, highlightedId: 'r2' }));
    expect(card.dataset.selected).toBe('true');
    await act(async () => view.host.querySelector<HTMLElement>('[data-testid="sr-zone-supply-2"] button[aria-pressed]')!.click());
    expect(onSelectZone).toHaveBeenLastCalledWith(null);
    await view.unmount();
  });

  it('keeps Basic zone ranges but renders no S/R context values', async () => {
    const view = mount();
    await view.render(panel(false));
    const { host } = view;
    expect(host.querySelector('[data-testid="sr-zone-supply-2-range"]')?.textContent).toBe('$144.85 – $150.59');
    expect(host.querySelector('[data-testid="sr-zone-supply-2-summary"]')).toBeNull();
    expect(host.querySelector('[data-testid="sr-zone-supply-2-score"]')).toBeNull();
    expect(host.querySelector('[data-testid="sr-zone-supply-2-locked"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/ชน \d+|\/100|Order Block|รับอยู่|ต้านอยู่/);
    expect(host.querySelector('button[aria-label^="ดูรายละเอียด"]')).toBeNull();
    // The caveat is not S/R Context: Basic readers see it too.
    expect(host.querySelector('[data-testid="sr-backtest-disclaimer"]')).not.toBeNull();
    await view.unmount();
  });

  it('shows the zone trade plan with stop, targets, an RR warning and fixed-risk sizing', async () => {
    const onTogglePlanOnChart = vi.fn();
    const plan = buildZoneTradePlan(ZONES, 135.43, 2);
    const view = mount();
    await view.render(panel(true, { plan, onTogglePlanOnChart }));
    const { host } = view;
    // Entry at the top of the nearest demand, stop 0.1 ATR below its bottom.
    expect(host.querySelector('[data-testid="sr-plan-entry"]')?.textContent).toContain('$134.30');
    expect(host.querySelector('[data-testid="sr-plan-stop"]')?.textContent).toContain('$132.20');
    // First target is the front edge of the nearest supply above the entry.
    expect(host.querySelector('[data-testid="sr-plan-target-1"]')?.textContent).toContain('$136.78');
    expect(host.querySelector('[data-testid="sr-plan-target-2"]')?.textContent).toContain('$144.85');
    // 2.48 reward on 2.10 risk is below 1:2 — the plan says so.
    expect(host.querySelector('[data-testid="sr-plan-rr"]')?.textContent).toBe('ราคาต้องขึ้น +1.85% จากจุดเข้าจึงถึงเป้าแรก · RR 1:1.2 ต่ำกว่าเกณฑ์ 1:2 กำไรไม่คุ้มความเสี่ยง');
    expect(host.querySelector('[data-testid="sr-plan-rr"]')?.className).not.toMatch(/emerald|amber|rose/);
    // $1,000 at 1% allows $10 over a $2.10 stop: 4 whole shares, so $8.40 at risk.
    expect(host.querySelector('[data-testid="sr-plan-size-result"]')?.textContent)
      .toBe('ซื้อได้ 4 หุ้น ใช้เงิน $537.20 · ขาดทุนสูงสุดถ้าโดน stop ≈ $8.40 · กำไรถ้าถึงเป้าแรก ≈ $9.92');
    expect(host.querySelector('[data-testid="sr-plan-holder"]')?.textContent).toContain('$136.78');
    // One caveat, straight under the plan's heading, with all five points.
    const caveats = host.querySelectorAll('[data-testid="sr-backtest-disclaimer"]');
    expect(caveats).toHaveLength(1);
    expect(caveats[0].previousElementSibling?.textContent).toContain('แผนเทรดจากโซน');
    for (const point of ['ไม่ต่างจากสุ่ม', 'ไม่กำไรหลังหักต้นทุน', 'ไม่ใช่สัญญาณซื้อขาย', 'กระโดดข้าม stop', 'ยังไม่รวมค่าธรรมเนียม']) {
      expect(caveats[0].textContent).toContain(point);
    }

    const capital = host.querySelector<HTMLInputElement>('[data-testid="sr-plan-capital"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(capital, '5000');
      capital.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="sr-plan-size-result"]')?.textContent).toContain('$48.30');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(capital, '100');
      capital.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="sr-plan-size-result"]')?.textContent).toBe('ซื้อไม่ได้แม้ 1 หุ้น: ทุนน้อยกว่าราคา 1 หุ้น ($134.30)');

    await act(async () => host.querySelector<HTMLInputElement>('[data-testid="sr-plan-chart-toggle"]')!.click());
    expect(onTogglePlanOnChart).toHaveBeenLastCalledWith(true);
    await view.unmount();
  });

  it('never renders the plan without S/R Context', async () => {
    const view = mount();
    await view.render(panel(false, { plan: buildZoneTradePlan(ZONES, 135.43, 2) }));
    expect(view.host.querySelector('[data-testid="sr-plan"]')).toBeNull();
    await view.unmount();
  });

  it('shows the engine reason when no zone could be built', async () => {
    const view = mount();
    await view.render(panel(true, { rows: [], unavailableReason: 'ต้องมีแท่งเทียนที่ปิดแล้วอย่างน้อย 15 แท่ง' }));
    expect(view.host.querySelector('[data-testid="sr-unavailable"]')?.textContent).toContain('15 แท่ง');
    expect(view.host.querySelector('[data-testid="sr-nearest"]')).toBeNull();
    expect(view.host.querySelector('[data-testid="sr-backtest-disclaimer"]')).toBeNull();
    await view.unmount();
  });
});
