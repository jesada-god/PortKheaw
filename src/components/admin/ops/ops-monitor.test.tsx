// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateOps, newsSteps } from '@/src/lib/ops/health';
import { emptyStore, eventRow, healthyEvidence, MIN, OPEN_AT } from '@/src/lib/ops/fixtures';
import type { OpsLiveView } from '@/src/lib/ops/live';
import { OPS_SERVICES, type OpsEvidence, type OpsStoreData } from '@/src/lib/ops/types';

const retry = vi.fn();
const pause = vi.fn();
const arrive = vi.fn();
vi.mock('@/app/admin/reliability/actions', () => ({
  retryFailedNewsAction: (form: FormData) => retry(form), setAiPauseAction: (form: FormData) => pause(form),
}));
// jsdom draws no canvas; what reaches the picture is what matters here.
vi.mock('./OpsScene', async () => {
  const { useImperativeHandle } = await import('react');
  return { OpsScene: ({ ref }: { ref: React.Ref<unknown> }) => { useImperativeHandle(ref, () => ({ arrive, replay: vi.fn() })); return <div data-testid="scene" />; } };
});
const { OpsMonitor } = await import('./OpsMonitor');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function look(overrides: Partial<OpsStoreData> = {}, failed = 0, facts: Partial<OpsEvidence> = {}): OpsLiveView {
  const evidence = healthyEvidence(OPEN_AT, facts);
  evidence.news!.failed = failed;
  const store = emptyStore({ lastId: 7, ...overrides });
  const report = evaluateOps({ evidence, store, now: OPEN_AT });
  return {
    at: OPEN_AT, store: store.state, report, lastId: store.lastId, events: store.events, minutes: store.minutes, jobs: store.jobs,
    names: Object.fromEntries(OPS_SERVICES.map((id) => [id, { name: id, short: id, provider: id }])) as OpsLiveView['names'],
    incidents: [], news: { steps: newsSteps({ evidence, store, report }), facts: evidence.news },
    quota: { ...evidence.gemini!, fullAt: null }, usage: evidence.usage, aiPausedUntil: store.aiPausedUntil, webhookAt: null, deploy: { build: null, at: null },
  };
}

let box: HTMLDivElement;
let root: Root;
let hidden = false;
const fetchMock = vi.fn();
const $ = (id: string) => box.querySelector(`[data-testid="${id}"]`);
const press = async (label: string) => {
  const button = [...box.querySelectorAll('button')].find((one) => one.textContent === label);
  expect(button, label).toBeTruthy();
  await act(async () => { button!.click(); });
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = (view: OpsLiveView | null) => act(async () => { root.render(<OpsMonitor first={view} diagnostics={<p>ตั้งค่า</p>} />); });
const turn = (value: boolean) => act(async () => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });

beforeEach(() => {
  vi.useFakeTimers({ now: OPEN_AT });
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  window.history.replaceState(null, '', '/admin-0123456789abcdef01234567/reliability');
  HTMLDialogElement.prototype.showModal = function open() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; this.dispatchEvent(new Event('close')); };
  for (const mock of [retry, pause, arrive, fetchMock]) mock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(look())));
  vi.stubGlobal('fetch', fetchMock);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('asking for what is new', () => {
  it('asks every five seconds from the last event it has, at the address being looked at', async () => {
    const event = eventRow('price', 'ok', OPEN_AT + 1_000, { id: 8 });
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(look({ lastId: 8, events: [event] }))));
    await show(look());
    await pass(4_900);
    expect(fetchMock).not.toHaveBeenCalled();
    await pass(200);
    expect(fetchMock.mock.calls[0][0]).toBe('/admin-0123456789abcdef01234567/live?after=7');
    expect(arrive).toHaveBeenCalledTimes(1);
    await pass(5_000);
    expect(fetchMock.mock.calls[1][0]).toContain('after=8');
  });

  it('asks nothing while the tab is hidden, and at once when it is looked at again', async () => {
    await show(look());
    await turn(true);
    await pass(10 * MIN);
    expect(fetchMock).not.toHaveBeenCalled();
    await turn(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Long away: it starts over instead of leaving a hole in the hour.
    expect(fetchMock.mock.calls[0][0]).not.toContain('after');
    expect(arrive).not.toHaveBeenCalled();
  });

  it('says it cannot read, and why, instead of keeping an old green', async () => {
    fetchMock.mockImplementation(async () => { throw new TypeError('offline'); });
    await show(look());
    await pass(5_100);
    expect($('ops-lost')?.textContent).toContain('ติดต่อเว็บไม่ได้');
    fetchMock.mockImplementation(async (url: string) => new Response('{}', { status: url === '/api/health' ? 503 : 500 }));
    await pass(15_100);
    expect($('ops-lost')?.textContent).toContain('ฐานข้อมูลไม่ตอบ');
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(look())));
    await pass(15_100);
    expect($('ops-lost')).toBeNull();
  });
});

describe('a store that is not there yet', () => {
  it('says there is no data, and offers neither button', async () => {
    await show(look({ state: 'missing', lastId: 0 }, 4));
    expect($('ops-missing')).toBeTruthy();
    expect($('ops-monitor')?.getAttribute('data-store')).toBe('missing');
    await press('ดูแลระบบ');
    const tools = [...$('ops-controls')!.querySelectorAll('.ops-tool button')] as HTMLButtonElement[];
    expect(tools).toHaveLength(2);
    expect(tools.every((button) => button.disabled)).toBe(true);
    expect(box.textContent).toContain('ตั้งค่า');
  });
});

describe('the last seven days', () => {
  const answer = (week: unknown) => fetchMock.mockImplementation(async (url: string) => new Response(JSON.stringify(String(url).includes('view=week') ? week : look())));
  it('is asked for only when its part is opened, and starts on the latest trouble', async () => {
    const row = (slot: number, passed: number, failed: number) => ({ slot, service: 'price', passed, failed, empty: 0, msTotal: 400, msCount: 2 });
    answer({ state: 'ready', week: { slot: 100, rows: [row(98, 7, 5), row(100, 30, 0)] } });
    await show(look());
    expect(fetchMock).not.toHaveBeenCalled();
    await press('ความเร็วและข้อมูล');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/admin-0123456789abcdef01234567/live?view=week']);
    expect(box.querySelectorAll('.ops-week-bars i')).toHaveLength(9 * 28);
    expect($('ops-week-detail')?.textContent).toContain('พัง 5');
    await press('ถัดไป');
    expect($('ops-week-detail')?.textContent).toContain('ไม่มีการเรียก');
    await press('ถัดไป');
    expect($('ops-week-detail')?.textContent).toContain('ผ่าน 30');
  });
  it('says there is no data before its migration is run', async () => {
    answer({ state: 'missing' });
    await show(look());
    await press('ความเร็วและข้อมูล');
    expect($('ops-week')?.textContent).toContain('ยังไม่มีข้อมูล');
  });
});

describe('yellow and red', () => {
  const refused = [1, 2, 3].map((ago) => eventRow('options', 'failed', OPEN_AT - ago * MIN, { code: 'http_403' }));
  const broken = look({ recent: refused, events: [...refused].reverse() }, 0, { gemini: { usedToday: 200, limit: 200, tokensIn: 0, tokensOut: 0 } });
  it('lists only the red ones, says where to go, and copies what a fixer needs', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await show(broken);
    await press('ต้องแก้1');
    expect([...$('ops-todo')!.querySelectorAll('[data-service]')].map((one) => one.getAttribute('data-service'))).toEqual(['options']);
    expect($('ops-todo')?.textContent).toContain('กุญแจหรือสิทธิ์');
    await press('คัดลอกให้ Claude');
    expect(writeText.mock.calls[0]![0]).toContain('code=http_403');
    expect($('ops-todo')?.textContent).toContain('คัดลอกแล้ว');
    writeText.mockRejectedValue(new Error('denied'));
    await press('คัดลอกให้ Claude');
    expect($('ops-todo')?.textContent).toContain('คัดลอกอัตโนมัติไม่ได้');
  });
  it('gives the time a spent allowance comes back, in yellow', async () => {
    await show(broken);
    const model = $('ops-services')!.querySelector('[data-service=gemini]')!;
    expect(model.getAttribute('data-level')).toBe('slow');
    expect(model.textContent).toContain('กลับมา 07:00 น. · อีก 8 ชม.');
  });
  it('says so when there is nothing to fix', async () => {
    await show(look());
    await press('ต้องแก้');
    expect($('ops-todo')?.textContent).toContain('ไม่มีอะไรต้องแก้');
  });
});

describe('the two buttons', () => {
  it('asks first, and sends the same id when the first answer never came back', async () => {
    retry.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ ok: true, message: 'ส่งแล้ว' });
    await show(look({}, 4));
    await press('ดูแลระบบ');
    await press('ลองใหม่');
    expect(retry).not.toHaveBeenCalled();
    await press('ยืนยัน');
    await press('ยืนยัน');
    const [first, second] = retry.mock.calls.map(([form]) => (form as FormData).get('actionId'));
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(box.textContent).toContain('ส่งแล้ว');
  });

  it('pauses for the time chosen, and offers to resume while paused', async () => {
    pause.mockResolvedValue({ ok: true, message: 'หยุดแล้ว' });
    await show(look());
    await press('ดูแลระบบ');
    await press('หยุด AI');
    await press('6 ชั่วโมง');
    await press('ยืนยัน');
    expect((pause.mock.calls[0][0] as FormData).get('minutes')).toBe('360');
    expect((pause.mock.calls[0][0] as FormData).get('confirm')).toBe('yes');
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(look({ aiPausedUntil: OPEN_AT + 60 * MIN }))));
    await pass(5_100);
    await press('เปิด AI');
    await press('ยืนยัน');
    expect((pause.mock.calls[1][0] as FormData).get('minutes')).toBe('0');
  });
});

describe('requests to outside services', () => {
  it('shows today against the usual day and warns near a limit', async () => {
    await show({ ...look(), usage: [
      { id: 'alpha-vantage', name: 'AV', today: 21, failedToday: 2, usual: 12, limit: 25 },
      { id: 'yahoo', name: 'YH', today: 1_900, failedToday: 0, usual: null, limit: null },
    ] });
    expect($('ops-tight')?.textContent).toContain('AV 21/25');
    expect($('ops-tight')?.textContent).not.toContain('YH');
    await press('โควตา');
    expect($('ops-usage')?.textContent).toContain('21 / 25');
    expect($('ops-usage')?.textContent).toContain('1,900');
  });

  it('says it has nothing yet instead of showing zero', async () => {
    await show(look());
    expect($('ops-tight')).toBeNull();
    await press('โควตา');
    expect($('ops-usage')?.textContent).toContain('ยังไม่มีข้อมูล');
  });
});
