import { describe, expect, it, vi } from 'vitest';
import type { NormalizedMarketEvent } from '@/src/lib/market-data/realtime';
import { GatewayHub } from './hub';
import { resolveClientAddress } from './runtime';
import type { SendResult, SocketLike } from './socket';

class FakeClient implements SocketLike {
  readonly frames: Array<Record<string, unknown>> = [];
  private receiveCb?: (data: string) => void;
  send(data: string): SendResult { this.frames.push(JSON.parse(data)); return 'sent'; }
  isOpen(): boolean { return true; }
  ping(): void {}
  close(): void {}
  detach(): void {}
  onOpen(): void {}
  onMessage(cb: (data: string) => void): void { this.receiveCb = cb; }
  onClose(): void {}
  onError(): void {}
  onPing(): void {}
  onPong(): void {}
  ask(symbols: string[], channels: string[], type = 'subscribe'): void { this.receiveCb?.(JSON.stringify({ type, symbols, channels })); }
  prices(): number[] { return this.frames.filter((f) => f.type === 'event').map((f) => (f.event as { price: number }).price); }
  rejected(): unknown { return this.frames.findLast((f) => f.type === 'limit-exceeded')?.rejected; }
}
const trade = (symbol: string, price: number): NormalizedMarketEvent => ({ kind: 'trade', symbol, price, size: 1, timestampMs: 1 });
const STOCK_PAGE = ['trades', 'bars', 'updatedBars'];

function setup() {
  const bootstrapSnapshot = vi.fn(async () => null);
  const hub = new GatewayHub({
    feed: 'live-feed', realtime: true, applySubscribe: () => {}, applyUnsubscribe: () => {},
    maxSymbols: 4, listClients: { reservedSymbols: 2 }, bootstrapSnapshot,
  });
  const join = () => { const client = new FakeClient(); hub.addClient(client); return client; };
  return { hub, join, bootstrapSnapshot };
}

describe('clients that list many stocks', () => {
  it('get only the latest trade per flush, while a stock page gets every one at once', () => {
    const { hub, join } = setup();
    const list = join(); const page = join();
    list.ask(['AAPL'], ['trades']); page.ask(['AAPL'], STOCK_PAGE);
    hub.handleUpstreamEvent(trade('AAPL', 1)); hub.handleUpstreamEvent(trade('AAPL', 2));
    expect(page.prices()).toEqual([1, 2]);
    expect(list.prices()).toEqual([]);
    hub.flushListPrices(); hub.flushListPrices();
    expect(list.prices()).toEqual([2]);
  });

  it('are sent nothing for a stock they have just let go', () => {
    const { hub, join } = setup();
    const list = join();
    list.ask(['AAPL'], ['trades']);
    hub.handleUpstreamEvent(trade('AAPL', 1));
    list.ask(['AAPL'], ['trades'], 'unsubscribe');
    hub.flushListPrices();
    expect(list.prices()).toEqual([]);
  });

  it('leave the reserved places to stock pages, but may join a stock already followed', () => {
    const { join } = setup();
    const list = join(); const page = join();
    list.ask(['A', 'B', 'C'], ['trades']);
    expect(list.rejected()).toEqual(['C']);
    page.ask(['C'], STOCK_PAGE);
    expect(page.rejected()).toBeUndefined();
    list.frames.length = 0;
    list.ask(['C'], ['trades']);
    expect(list.rejected()).toBeUndefined();
  });

  it('do not spend a provider lookup per row', () => {
    const { join, bootstrapSnapshot } = setup();
    join().ask(['A', 'B'], ['trades']);
    expect(bootstrapSnapshot).not.toHaveBeenCalled();
    join().ask(['A'], STOCK_PAGE);
    expect(bootstrapSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe('resolveClientAddress', () => {
  it('trusts X-Real-IP on Railway only, and only when it is an address', () => {
    const railway = { RAILWAY_PROJECT_ID: 'p' };
    expect(resolveClientAddress('203.0.113.7', '100.64.0.2', railway)).toBe('203.0.113.7');
    expect(resolveClientAddress('nonsense', '100.64.0.2', railway)).toBe('100.64.0.2');
    expect(resolveClientAddress('203.0.113.7', '198.51.100.1', {})).toBe('198.51.100.1');
    expect(resolveClientAddress(undefined, undefined, railway)).toBe('unknown');
  });
});
