// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_MUST_NOT_SAY, NEVER_SAY } from '@/src/lib/presentation/banned-copy';
import type { WatchlistRow } from '@/src/lib/watchlist/rows';
import type { WatchlistActionResult } from '@/src/lib/watchlist/types';

/**
 * The screen, RENDERED AND HYDRATED — not read as source text.
 *
 * The same discipline `MarketStatusCard.test.tsx` states: a contract test that
 * greps a component proves a string exists in a file. It cannot tell whether
 * the string reaches a reader, whether the branch that prints it is reachable,
 * or whether a `null` slipped through as the text "null". And it certainly
 * cannot tell whether the expand row actually expands.
 *
 * So everything here mounts the real component into a real DOM, CLICKS things,
 * and asserts on `textContent` afterwards. The detail assertions in particular
 * are only meaningful post-interaction: a static render has no detail row at
 * all, so a source-reading test would happily pass on a component whose
 * disclosure never opened.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

const actions = {
  addWatchlistItemAction: vi.fn(async (): Promise<WatchlistActionResult> => ({ ok: true })),
  removeWatchlistItemAction: vi.fn(async (): Promise<WatchlistActionResult> => ({ ok: true })),
  chooseOverviewWatchlistAction: vi.fn(async () => ({ ok: true as const })),
  createWatchlistAction: vi.fn(async () => ({ ok: true as const, watchlistId: 'list-3' })),
  deleteWatchlistAction: vi.fn(async () => ({ ok: true as const })),
  renameWatchlistAction: vi.fn(async () => ({ ok: true as const })),
  setWatchlistPinAction: vi.fn(async () => ({ ok: true as const })),
};
vi.mock('@/app/watchlist/actions', () => actions);

type Said = { title: string; message?: string; action?: { label: string; onClick: () => void } };
const toasts: Said[] = [];
vi.mock('@/src/components/ui/Toast', () => ({
  useToast: () => ({ addToast: (toast: Said) => { toasts.push(toast); } }),
}));

vi.mock('@/src/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }));

vi.mock('@/src/components/instruments/InstrumentLogo', () => ({
  InstrumentLogo: ({ symbol }: { symbol: string }) => <span>{symbol}</span>,
}));

const { WatchlistV2Client } = await import('./WatchlistV2Client');

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  toasts.length = 0;
  router.replace.mockClear();
  Object.values(actions).forEach((action) => action.mockClear());
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function row(overrides: Partial<WatchlistRow> = {}): WatchlistRow {
  return {
    id: `id-${overrides.symbol ?? 'AAPL'}`,
    symbol: 'AAPL',
    createdAt: '2026-01-01T00:00:00.000Z',
    watchlistId: 'list-1',
    pinned: false,
    companyName: 'Apple',
    logoUrl: null,
    price: 210.5,
    currency: 'USD',
    day: {
      change: 2.1,
      changePercent: 1.01,
      sessionDate: null,
      source: 'live',
      copy: { label: 'วันนี้', caption: 'ตลาดกำลังซื้อขายอยู่ ตัวเลขนี้ขยับตามราคาล่าสุด' },
    },
    trend: { level: 'good', word: 'ขาขึ้น', demoted: false },
    expanded: { support: 200, resistance: 220, volume: 1_200_000, earningsDays: 3 },
    ...overrides,
  };
}

const LISTS = [{ id: 'list-1', name: 'รายการโปรด' }, { id: 'list-2', name: 'ระยะยาว' }];

/** `list-1` is open and holds the rows; `list-2` is empty. */
async function render(rows: WatchlistRow[], { lists = LISTS, covered = true, showsTrend = true, late = false } = {}) {
  const signals = Object.fromEntries(rows.map((item) => [item.symbol, { trend: item.trend, expanded: item.expanded }]));
  // As the server sends them: prices now, everything the signal knows later.
  const priced = rows.map((item): WatchlistRow => ({
    ...item,
    trend: { level: 'unknown', word: 'ยังไม่มีข้อมูล', demoted: false },
    expanded: { ...item.expanded, support: null, resistance: null },
  }));
  await act(async () => {
    root.render(
      <WatchlistV2Client
        watchlist={{ id: 'list-1', name: 'รายการโปรด' }}
        choices={{ multiple: true, lists: lists.map((list) => ({ ...list, symbols: list.id === 'list-1' ? rows.map((item) => item.symbol) : [] })) }}
        homeListId="list-1"
        rows={priced}
        showsTrend={showsTrend}
        showsEarnings
        signals={late ? new Promise(() => {}) : Promise.resolve(covered ? signals : {})}
        lines={Promise.resolve({})}
      />,
    );
  });
}

const text = () => document.body.textContent ?? '';
const list = () => container.textContent ?? '';
const find = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const click = async (selector: string) => {
  const element = find(selector);
  if (!element) throw new Error(`no element for ${selector}`);
  await act(async () => { element.click(); });
};
const more = (symbol: string) => click(`[data-testid="watchlist-more-${symbol}"]`);
const order = () => [...container.querySelectorAll('[data-testid^="watchlist-open-"]')]
  .map((node) => node.getAttribute('data-testid')!.replace('watchlist-open-', ''));

/** Through the prototype's setter, or React does not see a controlled field change. */
async function type(selector: string, value: string) {
  const input = find(selector) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(selector: string) {
  await act(async () => { find(selector)!.closest('form')!.requestSubmit(); });
}

const move = (symbol: string, changePercent: number | null, extra: Partial<WatchlistRow> = {}) => row({
  id: symbol, symbol, ...extra, day: { ...row().day, changePercent },
});

describe('the row', () => {
  it('shows the symbol, the price, the move and the trend', async () => {
    await render([row()]);
    for (const fact of ['AAPL', '210.50', '+1.01%', 'ขาขึ้น', 'งบอีก 3 วัน', 'วันนี้']) expect(list(), fact).toContain(fact);
    expect(find('[data-testid="watchlist-open-AAPL"]')!.getAttribute('href')).toBe('/stock/AAPL');
  });

  it('keeps the other numbers for the sheet', async () => {
    await render([row()]);
    for (const extra of ['แนวรับ', 'แนวต้าน', 'ปริมาณซื้อขาย']) expect(text(), extra).not.toContain(extra);
    await more('AAPL');
    for (const fact of ['Apple', 'แนวรับ', '200.00', 'แนวต้าน', '220.00', '1,200,000', 'อีก 3 วัน', 'ตลาดกำลังซื้อขายอยู่']) {
      expect(text(), fact).toContain(fact);
    }
  });

  it('opens the sheet on a phone tap without asking the server for anything', async () => {
    await render([row()]);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await click('[data-testid="watchlist-open-AAPL"]');
    expect(find('[role="dialog"]')).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    fetchSpy.mockRestore();
  });

  it('never prints a null, a NaN or a calm zero for missing data', async () => {
    await render([move('AAPL', null, { price: null, expanded: { support: null, resistance: null, volume: null, earningsDays: null } })]);
    await more('AAPL');
    for (const wrong of ['null', 'NaN', '0.00%']) expect(text(), wrong).not.toContain(wrong);
    expect(text()).toContain('ยังไม่มีราคา');
  });

  it('says nothing from either banned list, and publishes no score', async () => {
    await render([row({ trend: { level: 'neutral', word: 'ทรงตัว', demoted: false } })]);
    await more('AAPL');
    for (const phrase of [...CARD_MUST_NOT_SAY, ...NEVER_SAY, 'คะแนน', 'ความมั่นใจ']) expect(text(), phrase).not.toContain(phrase);
  });

  it('names the day the figure came from once the market is shut', async () => {
    await render([row({ day: { ...row().day, copy: { label: 'วันศุกร์', caption: 'ราคาปิดของวันศุกร์' } } })]);
    expect(find('[data-testid="watchlist-day-label"]')!.textContent).toContain('วันศุกร์');
  });
});

describe('what arrives after the prices', () => {
  it('shows prices while the trend is still being worked out', async () => {
    await render([row()], { late: true });
    expect(list()).toContain('210.50');
    expect(list()).not.toContain('ขาขึ้น');
    await more('AAPL');
    expect(text()).toContain('กำลังโหลด…');
  });

  it('says the trend on a phone too, and never signs a move that rounds to zero', async () => {
    await render([row({ day: { ...row().day, changePercent: -0.004 } })]);
    expect(find('[data-testid="watchlist-trend-phone-AAPL"]')!.textContent).toContain('ขาขึ้น');
    expect(list()).toContain('0.00%');
    expect(list()).not.toContain('-0.00%');
  });

  it('draws no trend, no empty cell and no support level for a plan without them', async () => {
    await render([row()], { showsTrend: false, covered: false });
    expect(find('[data-testid="watchlist-trend-AAPL"]')).toBeNull();
    expect(find('[data-testid="watchlist-trend-phone-AAPL"]')).toBeNull();
    await more('AAPL');
    expect(text()).not.toContain('แนวรับ');
    expect(text()).not.toContain('ยังไม่มีข้อมูล');
  });
});

describe('filter and sort', () => {
  const rows = () => [
    move('UPP', 2, { createdAt: '2026-01-01', expanded: { support: null, resistance: null, volume: null, earningsDays: 40 } }),
    move('DWN', -3, { createdAt: '2026-01-03', expanded: { support: null, resistance: null, volume: null, earningsDays: null } }),
    move('FLT', 0, { createdAt: '2026-01-02' }),
  ];

  it('counts what each filter holds and shows only that', async () => {
    await render(rows());
    expect(find('[data-testid="watchlist-filter-all"]')!.textContent).toBe('ทั้งหมด 3');
    expect(find('[data-testid="watchlist-filter-up"]')!.textContent).toBe('ขึ้น 1');
    await click('[data-testid="watchlist-filter-down"]');
    expect(order()).toEqual(['DWN']);
    await click('[data-testid="watchlist-filter-earnings"]');
    expect(order()).toEqual(['FLT']);
  });

  it('starts with the newest and sorts by what the reader picks', async () => {
    await render(rows());
    expect(order()).toEqual(['DWN', 'FLT', 'UPP']);
    const select = find('[data-testid="watchlist-sort"]') as HTMLSelectElement;
    await act(async () => { select.value = 'change'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(order()).toEqual(['UPP', 'FLT', 'DWN']);
  });
});

describe('several lists', () => {
  it('opens the list that is tapped', async () => {
    await render([row()]);
    expect(find('[data-testid="watchlist-tab-list-1"]')!.textContent).toBe('รายการโปรด 1');
    await click('[data-testid="watchlist-tab-list-2"]');
    expect(router.replace).toHaveBeenCalledWith('/watchlist?list=list-2', { scroll: false });
  });

  it('refuses an empty name without calling the server', async () => {
    await render([row()]);
    await click('[data-testid="watchlist-create-open"]');
    await type('#watchlist-create-name', '   ');
    await submit('#watchlist-create-name');
    expect(actions.createWatchlistAction).not.toHaveBeenCalled();
    expect(toasts.at(-1)?.title).toBe('สร้างไม่ได้');
  });

  it('creates a list by its trimmed name and goes to it', async () => {
    await render([row()]);
    await click('[data-testid="watchlist-create-open"]');
    await type('#watchlist-create-name', '  หุ้นเทค  ');
    await submit('#watchlist-create-name');
    expect(actions.createWatchlistAction).toHaveBeenCalledWith('หุ้นเทค');
    expect(router.replace).toHaveBeenCalledWith('/watchlist?list=list-3', { scroll: false });
  });

  it('renames the list that is open, named explicitly', async () => {
    await render([row()]);
    await click('[data-testid="watchlist-manage-open"]');
    await type('#watchlist-rename', 'ชื่อใหม่');
    await submit('#watchlist-rename');
    expect(actions.renameWatchlistAction).toHaveBeenCalledWith('list-1', 'ชื่อใหม่');
  });

  it('deletes only after a second step that names the list', async () => {
    await render([row()]);
    await click('[data-testid="watchlist-manage-open"]');
    await click('[data-testid="watchlist-delete-open"]');
    expect(actions.deleteWatchlistAction).not.toHaveBeenCalled();
    const said = find('[data-testid="watchlist-delete-confirm"]')!.textContent;
    expect(said).toContain('รายการโปรด');
    expect(said).toContain('ย้อนกลับไม่ได้');
    await click('[data-testid="watchlist-delete-submit"]');
    expect(actions.deleteWatchlistAction).toHaveBeenCalledWith('list-1');
    expect(router.replace).toHaveBeenCalledWith('/watchlist');
  });

  it('offers no delete on the only list, and says why', async () => {
    await render([row()], { lists: [LISTS[0]!] });
    await click('[data-testid="watchlist-manage-open"]');
    expect(find('[data-testid="watchlist-delete-open"]')).toBeNull();
    expect(text()).toContain('ลบรายการสุดท้ายไม่ได้');
  });
});

describe('what a stock can do from its sheet', () => {
  it('pins into the list the row belongs to', async () => {
    await render([row()]);
    await more('AAPL');
    await click('[data-testid="watchlist-pin-AAPL"]');
    expect(actions.setWatchlistPinAction).toHaveBeenCalledWith('list-1', 'AAPL', true);
  });

  it('leaves the open list at once, and undo puts it back with its pin', async () => {
    await render([row({ pinned: true })]);
    await more('AAPL');
    await click('[data-testid="watchlist-remove-AAPL"]');
    expect(actions.removeWatchlistItemAction).toHaveBeenCalledWith('AAPL', 'list-1');
    expect(order()).toEqual([]);
    expect(toasts.at(-1)?.action?.label).toBe('ย้อนกลับ');
    await act(async () => { toasts.at(-1)!.action!.onClick(); });
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('AAPL', 'list-1');
    expect(actions.setWatchlistPinAction).toHaveBeenCalledWith('list-1', 'AAPL', true);
    expect(order()).toEqual(['AAPL']);
  });

  it('stays when the removal was not saved', async () => {
    actions.removeWatchlistItemAction.mockResolvedValueOnce({ ok: false, code: 'database', message: 'พัง' });
    await render([row()]);
    await more('AAPL');
    await click('[data-testid="watchlist-remove-AAPL"]');
    expect(order()).toEqual(['AAPL']);
    expect(toasts.at(-1)).toMatchObject({ title: 'ลบไม่สำเร็จ', message: 'พัง' });
  });

  it('copies into another list from the picker', async () => {
    await render([row()]);
    await more('AAPL');
    await click('[data-testid="watchlist-choose-AAPL"]');
    await click('[data-testid="watchlist-picker-list-2"]');
    expect(actions.addWatchlistItemAction).toHaveBeenCalledWith('AAPL', 'list-2');
    expect(find('[data-testid="watchlist-tab-list-2"]')!.textContent).toBe('ระยะยาว 1');
  });
});
