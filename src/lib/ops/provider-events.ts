import { recordOpsEvent } from './record';
import type { OpsServiceId } from './types';

/** The reader asked for something that does not exist. Nothing is broken. */
export const READER_ERRORS: ReadonlySet<string> = new Set(['invalid-request', 'invalid-symbol', 'not-found', 'unsupported', 'insufficient-data']);

/** Which of the nine a provider call belongs to; null for one the centre does not watch. */
export function serviceOfProvider(provider: string, operation: string): OpsServiceId | null {
  if (provider === 'polygon') return 'price';
  if (provider.startsWith('yahoo')) return operation.includes('quote') ? 'price' : 'chart';
  if (provider.startsWith('alpaca')) return 'options';
  return null;
}

/** One finished provider call. `ms` null: refused without a request being sent. */
export function recordProviderHttp(provider: string, operation: string, ms: number | null, errorCode: string | null, retryAfterSeconds?: number): void {
  const service = serviceOfProvider(provider, operation);
  if (!service) return;
  /*
   * A plan that does not include Polygon's snapshot answers 403 and the previous
   * close is asked for instead. That is how it is meant to work.
   */
  const expected = errorCode !== null && (READER_ERRORS.has(errorCode) || (provider === 'polygon' && errorCode === 'forbidden'));
  recordOpsEvent({
    service, stage: operation, provider: provider.split('-')[0], ms: ms ?? undefined, code: errorCode,
    status: errorCode === null ? (ms ?? 0) > 5_000 ? 'slow' : 'ok' : expected ? 'skipped' : 'failed',
    ...(retryAfterSeconds ? { meta: { retryAfter: retryAfterSeconds } } : {}),
  });
}
