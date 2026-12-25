import { beforeEach, expect, it } from 'vitest';
import { recordProviderHttp, serviceOfProvider } from './provider-events';
import { flushOpsEvents, resetOpsRecorder, type OpsBatch } from './record';

let batch: OpsBatch | undefined;
beforeEach(() => { batch = undefined; resetOpsRecorder(async (next) => { batch = next; return 'ok'; }); });
const recorded = async (...args: Parameters<typeof recordProviderHttp>) => { recordProviderHttp(...args); await flushOpsEvents(); return batch?.p_events.at(-1); };

it('sorts providers into services', () => {
  expect(serviceOfProvider('polygon', 'quote')).toBe('price');
  expect(serviceOfProvider('yahoo-finance-chart', 'quote-fallback')).toBe('price');
  expect(serviceOfProvider('yahoo-finance-chart', 'candles-1d')).toBe('chart');
  expect(serviceOfProvider('alpaca-options-data', 'options-snapshots')).toBe('options');
  expect(serviceOfProvider('finnhub', 'quote')).toBeNull();
});
it('does not call a mistyped symbol or a missing plan feature a failure', async () => {
  expect(await recorded('polygon', 'quote', 90, 'not-found')).toMatchObject({ status: 'skipped' });
  expect(await recorded('polygon', 'quote', 90, 'forbidden')).toMatchObject({ status: 'skipped' });
  expect(await recorded('alpaca', 'options-chain', 90, 'forbidden')).toMatchObject({ status: 'failed' });
});
it('records success, slowness and failure', async () => {
  expect(await recorded('polygon', 'quote', 90, null)).toMatchObject({ status: 'ok', provider: 'polygon' });
  expect(await recorded('polygon', 'quote', 6_000, null)).toMatchObject({ status: 'slow' });
  expect(await recorded('polygon', 'quote', null, 'circuit_open')).toMatchObject({ status: 'failed', ms: null });
});
