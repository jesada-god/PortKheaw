// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeSocket {
  static CONNECTING = 0;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Array<{ type: string; symbols?: string[]; channels?: string[] }> = [];
  closed = false;
  private listeners = new Map<string, Array<(event: unknown) => void>>();
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, event: unknown = {}) { for (const listener of this.listeners.get(type) ?? []) listener(event); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
  receive(frame: unknown) { this.emit('message', { data: JSON.stringify(frame) }); }
  accept() { this.readyState = 1; this.emit('open'); this.receive({ type: 'connected', feed: 'live-feed', realtime: true }); }
}
const trade = (symbol: string, price: number, timestampMs = 1_000, session = 'regular') =>
  ({ type: 'event', event: { kind: 'trade', symbol, price, size: 1, timestampMs, session } });

let watchTrades: typeof import('./trades')['watchTrades'];

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubEnv('NEXT_PUBLIC_MARKET_WS_URL', 'wss://gateway.example/ws');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  ({ watchTrades } = await import('./trades'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('watchTrades', () => {
  it('shares one connection, asks for trades alone and gives each screen its own stocks', () => {
    const bubbles = vi.fn(); const list = vi.fn();
    const first = watchTrades(bubbles); const second = watchTrades(list);
    expect(FakeSocket.all).toHaveLength(0);
    first.set(['AAPL']); second.set(['AAPL', 'NVDA']);
    expect(FakeSocket.all).toHaveLength(1);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    expect(socket.sent).toEqual([{ type: 'subscribe', symbols: ['AAPL', 'NVDA'], channels: ['trades'] }]);
    socket.receive(trade('NVDA', 141));
    expect(list).toHaveBeenCalledWith('NVDA', 141);
    expect(bubbles).not.toHaveBeenCalled();

    second.stop();
    expect(socket.sent.at(-1)).toEqual({ type: 'unsubscribe', symbols: ['NVDA'], channels: ['trades'] });
    first.set([]);
    expect(socket.closed).toBe(true);
  });

  it('ignores trades outside the regular session and ones older than the last', () => {
    const listener = vi.fn();
    watchTrades(listener).set(['AAPL']);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    socket.receive(trade('AAPL', 10, 2_000));
    socket.receive(trade('AAPL', 11, 1_000));
    socket.receive(trade('AAPL', 12, 3_000, 'after-hours'));
    expect(listener.mock.calls).toEqual([['AAPL', 10]]);
  });

  it('reconnects by itself and asks for everything again, until nobody is watching', async () => {
    const watch = watchTrades(vi.fn());
    watch.set(['AAPL']);
    FakeSocket.all[0]!.accept();
    FakeSocket.all[0]!.emit('close', { code: 1006 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]!.accept();
    expect(FakeSocket.all[1]!.sent[0]).toMatchObject({ type: 'subscribe', symbols: ['AAPL'] });
    FakeSocket.all[1]!.emit('close', { code: 1006 });
    watch.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('replaces a connection that has gone silent', async () => {
    watchTrades(vi.fn()).set(['AAPL']);
    FakeSocket.all[0]!.accept();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(FakeSocket.all[0]!.closed).toBe(true);
    expect(FakeSocket.all.length).toBeGreaterThan(1);
  });

  it('asks again later for a stock the gateway had no room for', () => {
    const watch = watchTrades(vi.fn());
    watch.set(['AAPL', 'NVDA']);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    socket.receive({ type: 'limit-exceeded', limit: 30, requested: ['AAPL', 'NVDA'], accepted: ['AAPL'], rejected: ['NVDA'] });
    watch.set(['AAPL', 'NVDA']);
    expect(socket.sent.at(-1)).toMatchObject({ type: 'subscribe', symbols: ['NVDA'] });
  });
});
