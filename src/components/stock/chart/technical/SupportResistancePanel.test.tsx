// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SRZone } from '@/src/lib/analytics/supply-demand';
import { EntitlementProvider } from '@/src/components/subscription/EntitlementProvider';
import { SupportResistancePanel, toSupplyDemandRow, zoneDistanceText, zoneHistoryText } from './SupportResistancePanel';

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
      basisLabel="D1"
      unavailableReason={null}
      methodology="method"
      currency="$"
      contextEntitled={contextEntitled}
      selectedId={null}
      onSelectZone={() => undefined}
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
  it('lists highest price first with the price now between, two lines a zone', async () => {
    const view = mount();
    await view.render(panel(true));
    const { host } = view;
    const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const ids = [...host.querySelectorAll<HTMLElement>('ol > li[data-testid]')].map((node) => node.dataset.testid);
    expect(ids).toEqual(['sr-zone-supply-2', 'sr-zone-supply-1', 'sr-current-price', 'sr-zone-demand-1']);

    expect(at('sr-zone-supply-2').textContent).toBe('ต้าน 2ขึ้นอีก 7%144.85 – 150.59ต้านอยู่ 5 จาก 7 ครั้ง');
    expect(at('sr-current-price').textContent).toBe('ราคาตอนนี้$135.43');
    expect(at('sr-zone-demand-1').textContent).toBe('รับ 1ลงอีก 0.8%132.40 – 134.30ยังไม่เคยทดสอบ');
    // The 0–100 score showed no edge in the backtest, so it is never rendered, nor a rate that reads like odds.
    expect(host.textContent).not.toMatch(/\/100|แข็งแรง|\d%\)/);
    expect(host.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    await act(async () => at('sr-provenance-trigger').click());
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('ไม่ใช่สัญญาณซื้อขาย');
    await view.unmount();
  });

  it('counts finished tests only, in the words of the side the zone is on', () => {
    const text = (overrides: Partial<SRZone>) => zoneHistoryText(toSupplyDemandRow(zone({ role: 'demand', origin: 'demand', ...overrides }), true));
    // Five touches, but the fifth has not played out: four are finished.
    expect(text({ touches: 5, heldCount: 3, brokenCount: 1, pendingCount: 1 })).toBe('รับอยู่ 3 จาก 4 ครั้ง');
    expect(text({ touches: 1, heldCount: 0, brokenCount: 0, pendingCount: 1 })).toBe('กำลังทดสอบครั้งแรก');
    // A former support overhead resists now.
    expect(text({ role: 'supply', origin: 'demand', isFlipped: true, touches: 2, heldCount: 1, brokenCount: 1 })).toBe('ต้านอยู่ 1 จาก 2 ครั้ง');
  });

  it('shows the measured odds in place of the count, and says they are not a chance of profit', async () => {
    const ATR = 5;
    const rows = ZONES.map((item) => toSupplyDemandRow(item, true, ATR));
    const view = mount();
    await view.render(panel(true, { rows, selectedId: 'r1' }));
    const history = (id: string) => view.host.querySelector(`[data-testid="sr-zone-${id}-history"]`)?.textContent;
    expect(history('supply-2')).toBe('โอกาสต้านอยู่ ~75%');
    // Three holds in six, yet the odds come from thickness alone.
    expect(history('supply-1')).toBe('โอกาสต้านอยู่ ~65%');
    // Never tested is no longer a blank: thickness is known from the first day.
    expect(history('demand-1')).toBe('โอกาสรับอยู่ ~65%');
    expect(view.host.querySelector('[data-testid="sr-odds-note"]')?.textContent).toBe('โอกาสนับเมื่อราคามาถึงโซน ไม่ใช่โอกาสได้กำไร');

    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="ดูรายละเอียด โซนต้าน 1"]')!.click());
    const dialog = view.host.querySelector('[role="dialog"]')!.textContent!;
    for (const part of ['โอกาสต้านอยู่~65%', 'ชนทั้งหมด6', 'ภายใน 10 วันทำการ', 'แนวสุ่มที่หนาเท่ากันก็อยู่บ่อยพอกัน']) expect(dialog).toContain(part);
    // Two percentages for one zone would contradict each other.
    expect(dialog).not.toContain('อัตราต้านอยู่');
    await view.unmount();
  });

  it('gives no odds inside the zone, for other bars, or to a reader without S/R Context', () => {
    const inside = toSupplyDemandRow(zone({ role: 'active' }), true, 5);
    expect(inside.context?.odds).toEqual({ pct: null });
    expect(zoneHistoryText(inside)).toBe('กำลังทดสอบ');
    expect(toSupplyDemandRow(zone({}), true).context?.odds).toBeNull();
    expect(toSupplyDemandRow(zone({}), false, 5).context).toBeNull();
  });

  it('says how far, or that the price is inside', () => {
    expect(zoneDistanceText({ role: 'supply', distancePct: 18.4 })).toBe('ขึ้นอีก 18%');
    expect(zoneDistanceText({ role: 'demand', distancePct: -9.8 })).toBe('ลงอีก 10%');
    expect(zoneDistanceText({ role: 'active', distancePct: 0 })).toBe('อยู่ในโซน');
  });

  it('opens the picked zone with its last test and details, and closes it on a second press', async () => {
    const onSelectZone = vi.fn();
    const view = mount();
    await view.render(panel(true, { onSelectZone }));
    const row = () => view.host.querySelector<HTMLElement>('[data-testid="sr-zone-supply-1"]')!;
    expect(view.host.querySelector('[data-testid$="-more"]')).toBeNull();
    await act(async () => row().querySelector('button')!.click());
    expect(onSelectZone).toHaveBeenLastCalledWith('r1');

    await view.render(panel(true, { onSelectZone, selectedId: 'r1' }));
    expect(view.host.querySelectorAll('[data-testid$="-more"]')).toHaveLength(1);
    expect(row().dataset.selected).toBe('true');
    expect(row().textContent).toContain('ทดสอบล่าสุด 9 ธ.ค. 2569');
    // One Thai phrase for a flipped zone, once: no Flip Zone, no Broken Support.
    expect(row().textContent!.match(/เคยเป็นแนวรับ/g)).toHaveLength(1);
    expect(row().textContent).not.toMatch(/Flip|Broken/);

    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="ดูรายละเอียด โซนต้าน 1"]')!.click());
    expect(onSelectZone).toHaveBeenCalledTimes(1);
    const dialog = view.host.querySelector('[role="dialog"]')?.textContent;
    expect(dialog).toContain('ชนทั้งหมด6');
    expect(dialog).toContain('อัตราต้านอยู่50%');
    expect(dialog).toContain('ไม่ใช่โอกาสที่จะรับ/ต้านได้ในครั้งหน้า');
    expect(dialog).not.toMatch(/\/100|คะแนน/);

    await act(async () => row().querySelector('button')!.click());
    expect(onSelectZone).toHaveBeenLastCalledWith(null);
    await view.unmount();
  });

  it('keeps what else sits at a zone in its details', async () => {
    const view = mount();
    await view.render(panel(true, { selectedId: 'r2' }));
    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="ดูรายละเอียด โซนต้าน 2"]')!.click());
    expect(view.host.querySelector('[role="dialog"]')?.textContent).toContain('Order Block, FVG, VPVR HVN, ยุบรวม 3 โซน');
    await view.unmount();
  });

  it('keeps Basic zone ranges but renders no S/R context values', async () => {
    const view = mount();
    await view.render(panel(false, { selectedId: 'r2' }));
    const { host } = view;
    expect(host.querySelector('[data-testid="sr-zone-supply-2-range"]')?.textContent).toBe('144.85 – 150.59');
    expect(host.querySelector('[data-testid$="-history"]')).toBeNull();
    expect(host.querySelector('[data-testid="sr-context-locked"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/ชน \d+|\/100|Order Block|รับอยู่|ต้านอยู่|ทดสอบล่าสุด/);
    expect(host.querySelector('button[aria-label^="ดูรายละเอียด"]')).toBeNull();
    // The caveat is not S/R Context: Basic readers see it too.
    expect(host.querySelector('[data-testid="sr-backtest-disclaimer"]')).not.toBeNull();
    await view.unmount();
  });

  it('shows the engine reason when no zone could be built', async () => {
    const view = mount();
    await view.render(panel(true, { rows: [], unavailableReason: 'ต้องมีแท่งเทียนที่ปิดแล้วอย่างน้อย 15 แท่ง' }));
    expect(view.host.querySelector('[data-testid="sr-unavailable"]')?.textContent).toContain('15 แท่ง');
    expect(view.host.textContent).not.toContain('แตะโซน');
    await view.unmount();
  });
});
