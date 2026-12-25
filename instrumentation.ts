/**
 * Next's boot hook. Two jobs: count the requests that leave for outside
 * services, and refuse to start on a database that cannot store the labels this
 * build writes.
 *
 * `register()` runs once per server instance, before the first request is
 * served, which is the only moment where "stop" is still cheaper than "serve
 * wrong". See `src/lib/analytics/options-signal/schema-guard.ts` for why the
 * CONFLICTED label specifically earns a hard stop where a missing table would
 * not: this failure is selective and silent, and it corrupts a baseline that is
 * still being built.
 *
 * Guarded on the Node runtime. `register()` also runs in the Edge runtime, where
 * `server-only` and the Supabase admin client do not belong, and a schema check
 * one process already made is not made better by an edge worker repeating it.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { installUsageCounter } = await import('@/src/lib/ops/usage');
  installUsageCounter();

  const { assertOptionsSignalSchemaReady } = await import(
    '@/src/lib/analytics/options-signal/schema-boot-guard'
  );
  await assertOptionsSignalSchemaReady();
}

/**
 * Every unhandled server error — a page, a route handler, a server action —
 * as one structured log line (see `src/lib/observability/error-report.ts`).
 * Next calls this after the error has already been turned into a response, so
 * it only observes; it can never change what the visitor sees.
 */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routeType: string },
): Promise<void> {
  const { buildErrorReport, writeErrorReport } = await import('@/src/lib/observability/error-report');
  const failure = error as { message?: unknown; digest?: unknown; stack?: unknown };
  writeErrorReport(buildErrorReport({
    event: 'server_request_error',
    message: failure?.message ?? error,
    digest: failure?.digest,
    stack: failure?.stack,
    path: request?.path,
    method: request?.method,
    routeType: context?.routeType,
  }));
  const { recordOpsEvent } = await import('@/src/lib/ops/record');
  recordOpsEvent({ service: 'web', stage: context?.routeType ?? 'request', status: 'failed', code: 'server_error' });
}
