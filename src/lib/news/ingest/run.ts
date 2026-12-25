import 'server-only';
import { recordProviderCall } from '@/src/lib/monitoring/provider-call-meter';
import { recordOpsEvent } from '@/src/lib/ops/record';
import { modelRetryAfter } from '@/src/lib/ops/retry-after';
import { isMarketWideNews } from '../market-wide';
import type { NewsFetchResult, NewsProvider } from '../providers/contract';
import { loadMarketStories } from '../market-list';
import type { ClaimedNews, NewsStore, NewsUpsertItem } from '../store';
import { canonicalNewsSymbol, isNewsQuerySymbol } from '../symbols';
import {
  buildOverviewPrompt, checkOverview, overviewFingerprint, overviewStories, OVERVIEW_MAX_STORIES, OVERVIEW_MIN_STORIES,
} from './overview';
import { buildNewsPrompt, NEWS_PROMPT_VERSION, type NewsModelCall } from './summarize';
import { checkNewsSummary } from './validate';

/** Stories summarised per run, split evenly; an unused share goes to the other side. */
export const MARKET_SUMMARIES_PER_RUN = 5;
export const STOCK_SUMMARIES_PER_RUN = 5;
export const MAX_SUMMARY_ATTEMPTS = 3;

const FIRST_RUN_LOOKBACK_MS = 24 * 3_600_000;
/** Re-read this much, so a story published while a run was reading is not missed. */
const OVERLAP_MS = 30 * 60_000;
/** Longer than a run can live, so only a dead run's claim is taken over. */
const STALE_CLAIM_SECONDS = 5 * 60;

/*
 * The function is killed at 60 seconds. Fetching stops at 22; no model call,
 * which may take 20, starts after 34.
 */
const FETCH_BUDGET_MS = 22_000;
const LAST_MODEL_START_MS = 34_000;
const MODEL_CONCURRENCY = 5;
const UPSERT_CHUNK = 50;
/** The overview is rewritten at most hourly, and a failed attempt waits half an hour. */
const OVERVIEW_MIN_SECONDS = 3_600;
const OVERVIEW_RETRY_SECONDS = 1_800;

export interface NewsIngestDependencies {
  store: NewsStore;
  getProvider: () => NewsProvider;
  /** `null` when there is no Gemini key: stories are stored and wait. */
  callModel: NewsModelCall | null;
  /** An operator paused the model: stories are stored and wait, and that is not an error. */
  aiPaused?: boolean;
  /** Writes the market overview; without it none is written. */
  callOverview?: NewsModelCall | null;
  /** Collected whether or not anybody follows them. */
  alwaysFollow?: readonly string[];
  model: string;
  dailyLimit: number;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', entry: Record<string, unknown>) => void;
}

export interface NewsIngestReport {
  aiPaused: boolean;
  provider: string | null;
  fetched: number;
  created: number;
  changed: number;
  summarized: number;
  failed: number;
  released: number;
  overview: boolean;
  errors: string[];
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
}

/** A fixed word for the operations centre. A provider's own text is never one. */
const errorCode = (cause: unknown): string => {
  const status = (cause as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return `http_${status}`;
  return cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError') ? 'timeout' : 'request_failed';
};

const errorName = (cause: unknown): string => {
  const status = (cause as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return `HTTP ${status}`;
  return cause instanceof Error ? cause.name : 'unknown error';
};

/**
 * One pass: read what is new, store it, summarise some of it.
 *
 * Running it twice, or twice at once, is safe. The database decides what is new,
 * what changed and who may summarise it; see `202612240003_news_articles.sql`.
 * A news outage does not stop the backlog from being summarised, and a Gemini
 * outage does not stop stories from being stored.
 */
export async function runNewsIngest(dependencies: NewsIngestDependencies): Promise<NewsIngestReport> {
  const { store, callModel, model, dailyLimit } = dependencies;
  const now = dependencies.now ?? Date.now;
  const log = dependencies.log ?? ((level, entry) => console[level](JSON.stringify(entry)));
  const startedAt = now();
  const report: NewsIngestReport = {
    aiPaused: dependencies.aiPaused === true, provider: null, fetched: 0, created: 0, changed: 0, summarized: 0, failed: 0, released: 0, overview: false, errors: [],
  };
  const problem = (stage: string, detail: string) => {
    report.errors.push(`${stage}: ${detail}`);
    log('error', { event: 'news_ingest_error', stage, detail });
  };

  /** What the provider sent this round, for telling "nothing" from "nothing new". */
  let received = 0;
  let remaining: number | null = null;
  let fetchCode: string | null = null;
  let retryAfter: number | undefined;
  const fetchStartedAt = now();
  try {
    await fetchNews();
  } catch (cause) {
    fetchCode = (cause as { code?: unknown } | null)?.code === 'NEWS_PROVIDER_NOT_CONFIGURED' ? 'NEWS_PROVIDER_NOT_CONFIGURED' : 'store_error';
    problem('fetch', cause instanceof Error ? cause.message : 'unknown error');
  }
  const provider = report.provider;
  recordOpsEvent({
    service: 'news', stage: 'fetch', provider, ms: now() - fetchStartedAt,
    status: fetchCode ? 'failed' : report.fetched > 0 ? 'ok' : 'empty',
    code: fetchCode ?? (report.fetched > 0 ? null : received > 0 ? 'unreadable' : 'empty'),
    meta: { fetched: report.fetched, raw: received, remaining, retryAfter },
  });
  if (report.fetched > 0) {
    recordOpsEvent({
      service: 'news', stage: 'dedupe', status: 'ok',
      meta: { created: report.created, changed: report.changed, repeated: Math.max(0, report.fetched - report.created - report.changed) },
    });
  }
  try {
    if (report.aiPaused) recordOpsEvent({ service: 'gemini', stage: 'news-summary', status: 'skipped', code: 'paused' });
    else if (callModel) await summarizeNews(callModel);
    else problem('summarize', 'GEMINI_API_KEY is not set');
  } catch (cause) {
    problem('summarize', cause instanceof Error ? cause.message : 'unknown error');
  }
  try {
    if (dependencies.callOverview && !report.aiPaused) await writeOverview(dependencies.callOverview);
  } catch (cause) {
    problem('overview', cause instanceof Error ? cause.message : 'unknown error');
  }
  log('info', { event: 'news_ingest_run', durationMs: now() - startedAt, ...report });
  return report;

  async function fetchNews() {
    const provider = dependencies.getProvider();
    report.provider = provider.id;
    const deadlineAt = startedAt + FETCH_BUDGET_MS;
    const state = await store.ingestState(provider.id);
    const sinceOf = (scopes: readonly string[]) => new Date(Math.min(...scopes.map((scope) =>
      state[scope] ? Date.parse(state[scope]) - OVERLAP_MS : startedAt - FIRST_RUN_LOOKBACK_MS)));

    /** Returns false when asking this provider anything else is pointless. */
    const take = async (scopes: string[], query: string, result: NewsFetchResult, isMarketQuery: boolean) => {
      report.fetched += result.articles.length;
      received += result.received ?? result.articles.length;
      remaining = result.remaining ?? remaining;
      const items: NewsUpsertItem[] = result.articles.map((article) => {
        const isMarket = isMarketWideNews(article);
        // A story outside the market filter may still be stored already, and
        // changed. It is offered as a refresh; the ticker queries create it.
        return { article, isMarket, create: isMarket || !isMarketQuery };
      });
      for (const part of chunk(items, UPSERT_CHUNK)) {
        const saved = await store.upsert(part);
        report.created += saved.created;
        report.changed += saved.changed;
      }
      if (result.capped) log('warn', { event: 'news_ingest_page_limit', provider: provider.id, query });
      if (!result.error) {
        // Moved only after everything it covers is stored.
        await store.setIngestState(provider.id, scopes, new Date(startedAt));
        return true;
      }
      fetchCode ??= result.error.code;
      if (fetchCode === result.error.code) retryAfter = result.error.retryAfterSeconds ?? retryAfter;
      problem(`fetch ${query}`, result.error.code);
      return !['NEWS_PROVIDER_INVALID_KEY', 'NEWS_PROVIDER_RATE_LIMITED'].includes(result.error.code) && now() < deadlineAt;
    };

    if (!await take(['market'], 'market', await provider.fetchMarketNews({ since: sinceOf(['market']), deadlineAt }), true)) return;

    const symbols = [...new Set([...await store.followedSymbols(), ...dependencies.alwaysFollow ?? []].map(canonicalNewsSymbol))].filter(isNewsQuerySymbol);
    const scopeOf = (symbol: string) => `symbol:${symbol}`;
    // A ticker followed since the last run needs a day of history; the others do
    // not. The longest unread go first, so running out of time never starves one.
    const fresh = symbols.filter((symbol) => !state[scopeOf(symbol)]);
    const known = symbols.filter((symbol) => state[scopeOf(symbol)])
      .sort((a, b) => Date.parse(state[scopeOf(a)]!) - Date.parse(state[scopeOf(b)]!));
    const batches = [...chunk(fresh, provider.symbolBatchSize), ...chunk(known, provider.symbolBatchSize)];
    while (batches.length && now() < deadlineAt) {
      const batch = batches.shift()!;
      const scopes = batch.map(scopeOf);
      const result = await provider.fetchSymbolNews(batch, { since: sinceOf(scopes), deadlineAt });
      if (result.error?.code === 'NEWS_PROVIDER_BAD_REQUEST' && batch.length > 1) {
        // One ticker the provider rejects must not silence the rest.
        batches.unshift(...chunk(batch, Math.ceil(batch.length / 2)));
        continue;
      }
      if (!await take(scopes, `symbols ${batch[0]}+${batch.length - 1}`, result, false)) return;
    }
  }

  async function summarizeNews(call: NewsModelCall) {
    const claims = await store.claim({
      market: MARKET_SUMMARIES_PER_RUN, stock: STOCK_SUMMARIES_PER_RUN, dailyLimit,
      staleSeconds: STALE_CLAIM_SECONDS, maxAttempts: MAX_SUMMARY_ATTEMPTS,
    });
    const queue = [...claims];
    await Promise.all(Array.from({ length: Math.min(MODEL_CONCURRENCY, queue.length) }, async () => {
      for (let claim = queue.shift(); claim; claim = queue.shift()) {
        try {
          if (now() - startedAt > LAST_MODEL_START_MS) {
            await store.release(claim);
            report.released += 1;
          } else {
            await summarizeOne(claim, call);
          }
        } catch (cause) {
          // The claim stays and is taken over once it is stale.
          problem('save', cause instanceof Error ? cause.message : 'unknown error');
        }
      }
    }));
  }

  async function writeOverview(call: NewsModelCall) {
    if (now() - startedAt > LAST_MODEL_START_MS) return;
    const stories = overviewStories(await loadMarketStories(store, OVERVIEW_MAX_STORIES), now());
    if (stories.length < OVERVIEW_MIN_STORIES) return;
    const fingerprint = overviewFingerprint(stories);
    const token = await store.claimOverview(fingerprint, {
      minSeconds: OVERVIEW_MIN_SECONDS, retrySeconds: OVERVIEW_RETRY_SECONDS, dailyLimit,
    });
    if (!token) return;
    const callStartedAt = now();
    const metered = (outcome: 'success' | 'error', cause?: unknown) => recordProviderCall({
      provider: 'gemini', operation: 'news-overview', source: 'provider', outcome, durationMs: now() - callStartedAt,
      ...(outcome === 'error' ? { errorCode: errorCode(cause), meta: { retryAfter: modelRetryAfter(cause) } } : {}),
    });
    let answer;
    try {
      answer = await call(buildOverviewPrompt(stories));
    } catch (cause) {
      metered('error', cause);
      return problem('overview', `gemini: ${errorName(cause)}`);
    }
    metered('success');
    const checked = checkOverview(answer.text, stories);
    if (!checked.ok) return problem('overview', checked.reason);
    report.overview = await store.completeOverview(token, fingerprint, checked.overview);
  }

  async function summarizeOne(claim: ClaimedNews, call: NewsModelCall) {
    const fail = async (reason: string) => {
      report.failed += 1;
      log('warn', { event: 'news_summary_failed', article: claim.id, attempt: claim.attempts, reason });
      await store.fail(claim, reason, MAX_SUMMARY_ATTEMPTS);
    };
    const callStartedAt = now();
    let answer;
    try {
      answer = await call(buildNewsPrompt({
        title: claim.title, source: claim.source, publishedAt: claim.published_at,
        content: claim.content, sourceDepth: claim.source_depth,
      }));
    } catch (cause) {
      recordProviderCall({ provider: 'gemini', operation: 'news-summary', source: 'provider', outcome: 'error', durationMs: now() - callStartedAt, errorCode: errorCode(cause), meta: { retryAfter: modelRetryAfter(cause) } });
      return fail(`gemini: ${errorName(cause)}`);
    }
    recordProviderCall({ provider: 'gemini', operation: 'news-summary', source: 'provider', outcome: 'success', durationMs: now() - callStartedAt, meta: { tokensIn: answer.inputTokens, tokensOut: answer.outputTokens } });

    const checked = checkNewsSummary(answer.text, {
      title: claim.title, content: claim.content, symbols: claim.symbols,
      publishedAt: claim.published_at, sourceDepth: claim.source_depth,
    });
    if (!checked.ok) {
      recordOpsEvent({ service: 'news', stage: 'save', status: 'failed', code: 'check_failed', message: checked.reason });
      return fail(checked.reason);
    }
    if (checked.removed.length) log('warn', { event: 'news_summary_unsourced_removed', article: claim.id, removed: checked.removed });
    const saved = await store.complete(claim, {
      summary: checked.summary, model, promptVersion: NEWS_PROMPT_VERSION,
      inputTokens: answer.inputTokens, outputTokens: answer.outputTokens,
    });
    if (saved) {
      report.summarized += 1;
      recordOpsEvent({ service: 'news', stage: 'save', status: 'ok' });
    }
    // Otherwise the text changed while the model was writing; the new text is queued.
    else log('info', { event: 'news_summary_superseded', article: claim.id });
  }
}

