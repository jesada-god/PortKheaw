// @vitest-environment jsdom

/**
 * The one status badge beside the price.
 *
 * "ออฟไลน์" means prices cannot be fetched. The live stream being down is a
 * different fact: with the Gateway unreachable and REST still answering, the
 * price is current to the minute and the badge must say how late it is instead.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataFreshness, Quote } from '@/src/lib/market-data/types';
import type { ConnectionStatus } from '@/src/lib/stock-detail/market-source';
import { quoteResource, sessionResult, snapshotOf } from '@/src/test/fixtures/market-snapshot';
import { buildStockPriceHeaderModel } from './price-header';
import { StockPriceHeader } from './StockPriceHeader';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// App client components are transformed with the classic JSX runtime here, so
// they reference a global `React` (matches StockDetailHydration.test.tsx).
vi.stubGlobal('React', React);

const QUOTE: Quote = {
  symbol: 'AAPL',
  currency: 'USD',
  price: 187.42,
  open: 185,
  high: 188,
  low: 184,
  previousClose: 186,
  regularClose: 187.42,
  previousRegularClose: 186,
  change: 1.42,
  changePercent: 0.76,
  volume: 1_000_000,
  latestTradingDay: '2026-07-23',
  quoteTimestamp: '2026-07-23T14:30:00.000Z',
};

const EVALUATED_AT = '2026-07-23T14:31:00.000Z';

const FRESHNESS: DataFreshness = {
  status: 'delayed',
  asOf: '2026-07-23T14:30:00.000Z',
  maxAgeSeconds: 900,
};

type Session = Parameters<typeof sessionResult>[0];

interface Scenario {
  session?: Session;
  /** Server-anchored clock. 14:31Z is 10:31 in New York and 21:31 in Bangkok. */
  now?: string;
  quote?: Quote | null;
  extendedAt?: string;
  extendedStatus?: DataFreshness['status'];
  provider?: string;
  props?: Partial<React.ComponentProps<typeof StockPriceHeader>>;
}

function propsFor({ session = 'REGULAR', now = EVALUATED_AT, quote = QUOTE, extendedAt, extendedStatus = 'delayed', provider = 'alpaca', props }: Scenario) {
  const asOf = quote?.quoteTimestamp ?? null;
  return {
    symbol: 'AAPL',
    exchange: 'NASDAQ',
    sourceCurrency: 'USD',
    model: buildStockPriceHeaderModel({
      snapshot: snapshotOf({
        symbol: 'AAPL',
        session: sessionResult(session, { evaluatedAt: now, exchangeDate: '2026-07-23' }),
        quote: quoteResource(quote, { ...FRESHNESS, asOf }, provider),
        now,
        extended: extendedAt ? {
          session: session === 'PREMARKET' ? 'premarket' : 'after-hours',
          price: 188.1,
          asOf: extendedAt,
          tradingDate: '2026-07-23',
          freshness: { status: extendedStatus, asOf: extendedAt, maxAgeSeconds: 60 },
          provider,
        } : null,
      }),
      evaluatedAt: now,
    }),
    providerConfigured: true,
    quoteError: null,
    quoteLoading: false,
    quoteRetryAt: 0,
    onRetryQuote: () => {},
    fxQuote: null,
    evaluatedAt: now,
    ...props,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(scenario: Scenario = {}) {
  act(() => { root.render(React.createElement(StockPriceHeader, propsFor(scenario))); });
}

const badges = () => [...container.querySelectorAll('[data-testid="price-status-badge"]')];
const badge = () => {
  expect(badges().length).toBeLessThanOrEqual(1);
  return badges()[0]?.textContent ?? null;
};
const LIVE = { realtime: true, feed: 'iex', connectionState: 'connected' as ConnectionStatus };
const CLOSE_QUOTE: Quote = { ...QUOTE, quoteTimestamp: '2026-07-23T20:00:00.000Z' };

describe('the price status badge while the live stream is down', () => {
  it.each(['degraded', 'disconnected', 'reconnecting', 'connecting', 'awaiting-data', null] as const)(
    'says how late the price is, not "ออฟไลน์", when the stream is %s but prices still arrive',
    (connectionState) => {
      render({ props: { connectionState } });
      expect(badge()).toBe('ราคาล่าช้า · 21:30');
      expect(container.textContent).not.toContain('ออฟไลน์');
      expect(container.textContent).toContain('187.42');
    },
  );
});

describe('the price status badge when prices cannot be fetched', () => {
  it('reads offline with the time of the last price, and keeps that price', () => {
    render({ props: { fetchFailed: true, connectionState: 'degraded' } });
    expect(badge()).toBe('ออฟไลน์ · ข้อมูลล่าสุด 21:30');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('ออฟไลน์');
    expect(container.textContent).toContain('187.42');
  });

  it('reads offline when the browser has no network, whatever the stream last said', () => {
    render({ props: { ...LIVE, online: false } });
    expect(badge()).toBe('ออฟไลน์ · ข้อมูลล่าสุด 21:30');
  });

  it('still reads offline while the market is closed, and says "ข้อมูลล่าสุด" once', () => {
    render({ session: 'CLOSED', quote: CLOSE_QUOTE, now: '2026-07-24T02:00:00.000Z', props: { fetchFailed: true } });
    expect(badge()).toBe('ออฟไลน์ · ข้อมูลล่าสุด 03:00');
    expect(container.textContent).toContain('ปิดตลาด');
    expect(container.textContent?.match(/ข้อมูลล่าสุด/g)).toHaveLength(1);
  });

  it('claims no time when there has never been a price', () => {
    render({ quote: null, props: { fetchFailed: true } });
    expect(badge()).toBe('ออฟไลน์');
  });
});

describe('the price status badge while prices arrive', () => {
  it('says "ราคาสด" for a young streamed price in an open market', () => {
    render({ props: LIVE });
    expect(badge()).toBe('ราคาสด');
  });

  it('never says "ราคาสด" about an abnormally old price, even if the stream does', () => {
    render({ now: '2026-07-23T14:45:00.000Z', props: LIVE });
    expect(badge()).toBe('ราคาล่าช้า · 21:30');
  });

  describe('for a stock that trades rarely', () => {
    // 14:30 is the last deal; the stream has said nothing since because nobody traded.
    const QUIET = { realtime: false, feed: 'live-feed', connectionState: 'connected' as ConnectionStatus };
    const SIX_MINUTES_ON = '2026-07-23T14:36:00.000Z';

    it('stays "ราคาสด" past two minutes while the stream that delivered it is connected', () => {
      render({ now: SIX_MINUTES_ON, provider: 'live-feed', props: QUIET });
      expect(badge()).toBe('ราคาสด');
    });

    it.each(['awaiting-data', 'reconnecting', 'connecting', 'degraded', 'disconnected', null] as const)(
      'says how late it is once the stream is %s',
      (connectionState) => {
        render({ now: SIX_MINUTES_ON, provider: 'live-feed', props: { ...QUIET, connectionState } });
        expect(badge()).toBe('ราคาล่าช้า · 21:30');
      },
    );

    it('does not lend the stream\'s word to a price the stream did not deliver', () => {
      render({ now: SIX_MINUTES_ON, provider: 'alpaca', props: QUIET });
      expect(badge()).toBe('ราคาล่าช้า · 21:30');
    });

    it('gives up after ten minutes, and at once for a halted stock', () => {
      render({ now: '2026-07-23T14:40:30.000Z', provider: 'live-feed', props: QUIET });
      expect(badge()).toBe('ราคาล่าช้า · 21:30');
      render({ now: SIX_MINUTES_ON, provider: 'live-feed', props: { ...QUIET, symbolHalted: true } });
      expect(badge()).toBe('ราคาล่าช้า · 21:30');
    });

    it('covers a quiet after-hours print too, but never the completed close', () => {
      const at = { session: 'AFTER_HOURS' as const, quote: CLOSE_QUOTE, provider: 'live-feed', props: QUIET };
      render({ ...at, now: '2026-07-23T21:14:00.000Z', extendedAt: '2026-07-23T21:09:00.000Z', extendedStatus: 'realtime' });
      expect(badge()).toBe('ราคาสด');
      render({ ...at, now: '2026-07-23T20:03:00.000Z' });
      expect(badge()).toBeNull();
    });
  });

  it('dates a price that is not from today', () => {
    // 15:30 in New York on the 23rd is already the 24th in Bangkok.
    render({ quote: { ...QUOTE, quoteTimestamp: '2026-07-23T14:30:00.000Z' }, now: '2026-07-23T19:30:00.000Z' });
    expect(badge()).toBe('ราคาล่าช้า · 23/07 21:30');
  });

  it.each(['CLOSED', 'HOLIDAY'] as const)('says only "ปิดตลาด", never late or live, when %s', (session) => {
    render({ session, quote: CLOSE_QUOTE, now: '2026-07-24T02:00:00.000Z', props: LIVE });
    expect(badge()).toBeNull();
    expect(container.querySelector('[data-testid="current-session-label"]')?.textContent).toContain('ปิด');
    expect(container.textContent).not.toContain('ราคาล่าช้า');
    expect(container.textContent).not.toContain('ราคาสด');
  });

  it('uses the extended print, the newest price on screen, before and after hours', () => {
    render({ session: 'AFTER_HOURS', quote: CLOSE_QUOTE, now: '2026-07-23T21:10:00.000Z', extendedAt: '2026-07-23T21:09:00.000Z' });
    expect(badge()).toBe('ราคาล่าช้า · 04:09');
    render({
      session: 'AFTER_HOURS',
      quote: CLOSE_QUOTE,
      now: '2026-07-23T21:10:00.000Z',
      extendedAt: '2026-07-23T21:09:30.000Z',
      extendedStatus: 'realtime',
      props: LIVE,
    });
    expect(badge()).toBe('ราคาสด');
  });

  it('calls a completed close neither live nor late after hours, only the close of that day', () => {
    render({ session: 'AFTER_HOURS', quote: CLOSE_QUOTE, now: '2026-07-23T20:01:00.000Z', props: LIVE });
    expect(badge()).toBeNull();
    expect(container.querySelector('[data-testid="session-line"]')?.textContent).toContain('ราคาปิด 23/07');
    expect(container.textContent).not.toContain('หลังปิดตลาด');
  });

  it('puts the badge beside the price it describes, and "หลังปิดตลาด" only in that box', () => {
    render({ session: 'AFTER_HOURS', quote: CLOSE_QUOTE, now: '2026-07-23T21:10:00.000Z', extendedAt: '2026-07-23T21:09:00.000Z' });
    const line = container.querySelector('[data-testid="session-line"]')!;
    const box = container.querySelector('[data-testid="extended-hours-row"]')!;
    expect(line.textContent).toContain('ปิดตลาด');
    expect(line.textContent).toContain('ราคาปิด 23/07');
    expect(line.textContent).not.toContain('หลังปิดตลาด');
    expect(line.contains(badges()[0]!)).toBe(false);
    expect(box.contains(badges()[0]!)).toBe(true);
    expect(box.textContent).toContain('หลังปิดตลาด');
  });
});
