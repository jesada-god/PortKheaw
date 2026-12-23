/*
 * ERROR REPORTS, without a third-party service.
 *
 * Every report is ONE line of JSON on stderr, which Vercel keeps in its runtime
 * logs and lets you filter by `"event":"…_error"`. That is the whole pipeline:
 * no vendor, no key, no data leaving the deployment.
 *
 * What a report may carry is fixed here and nowhere else: the kind, a message
 * cut to a few hundred characters, a path with its query string and fragment
 * removed, Next's error digest, and the build. No user id, no e-mail, no cookie,
 * no query string (a query can hold a search term or a token) — enough to find
 * and reproduce a fault, and nothing that identifies who hit it.
 */

export const CLIENT_ERROR_MAX_BYTES = 4 * 1024;

const MAX_MESSAGE = 300;
const MAX_PATH = 200;
const MAX_STACK = 1_200;

export type ErrorReportKind = 'server_request_error' | 'client_render_error' | 'client_uncaught_error';

export interface ErrorReport {
  event: ErrorReportKind;
  message: string;
  path: string | null;
  digest: string | null;
  stack?: string | null;
  method?: string | null;
  routeType?: string | null;
  build: string | null;
}

/** Collapses whitespace, strips anything that looks like an e-mail or a bearer token, and cuts. */
export function scrubText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+\S+)/g, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** The path only: no origin, no query, no fragment. */
export function scrubPath(value: unknown): string | null {
  if (typeof value !== 'string' || !(value.startsWith('/') || /^https?:\/\//i.test(value))) return null;
  let path = value;
  try {
    path = new URL(value, 'https://local.invalid').pathname;
  } catch {
    path = value.split(/[?#]/)[0];
  }
  return path.startsWith('/') ? path.slice(0, MAX_PATH) : null;
}

export function buildErrorReport(input: {
  event: ErrorReportKind;
  message: unknown;
  path?: unknown;
  digest?: unknown;
  stack?: unknown;
  method?: unknown;
  routeType?: unknown;
}): ErrorReport {
  const build = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.PORTKHEAW_COMMIT_SHA ?? '').slice(0, 12) || null;
  return {
    event: input.event,
    message: scrubText(input.message, MAX_MESSAGE) || '(no message)',
    path: scrubPath(input.path),
    digest: typeof input.digest === 'string' ? input.digest.slice(0, 64) : null,
    stack: input.stack ? scrubText(input.stack, MAX_STACK) : null,
    method: typeof input.method === 'string' ? input.method.slice(0, 10) : null,
    routeType: typeof input.routeType === 'string' ? input.routeType.slice(0, 20) : null,
    build,
  };
}

export function writeErrorReport(report: ErrorReport): void {
  console.error(JSON.stringify(report));
}
