import 'server-only';
import { recordOpsEvent } from './record';

/**
 * Counts what a reader was answered, by the answer's own status.
 *
 * A refusal (not signed in, too many requests, a mistyped symbol) is an answer
 * and not a fault. Something thrown passes through untouched: the server's own
 * error hook writes that down, so it is not counted twice.
 */
export function watchRoute<Input extends unknown[], Answer extends Response>(
  stage: string, handler: (...input: Input) => Promise<Answer>,
): (...input: Input) => Promise<Answer> {
  return async (...input) => {
    const startedAt = Date.now();
    const response = await handler(...input);
    const failed = response.status >= 500;
    recordOpsEvent({
      service: 'web', stage, status: failed ? 'failed' : response.ok ? 'ok' : 'skipped',
      code: failed ? `http_${response.status}` : null, ms: Date.now() - startedAt,
    });
    return response;
  };
}
