import 'server-only';
import { createHash } from 'node:crypto';
import { recordProviderCall } from '@/src/lib/monitoring/provider-call-meter';
import { modelRetryAfter } from '@/src/lib/ops/retry-after';
import { BRIEF_MIN_SECONDS, BRIEF_MIN_STORIES, briefStories, briefStoryKeys, visibleBrief } from '../brief';
import { NEWS_MAX_COUNT } from '../feed';
import { NEWS_READ_MARGIN } from '../personalized';
import type { NewsStore } from '../store';
import type { NewsBrief } from '../types';
import { BRIEF_PROMPT_VERSION, buildBriefPrompt, checkBrief } from './brief';
import { modelErrorCode, type NewsModelCall } from './summarize';

/** Longer than the route may live, so only a dead writer's claim is taken over. */
const STALE_SECONDS = 45;
/** After a failure; doubles with each further one. */
const RETRY_SECONDS = 10 * 60;
/** Summaries one account can cause in a day, so nobody can spend everybody's. */
export const BRIEF_READER_DAILY_LIMIT = 15;

export interface BriefAnswer {
  brief: NewsBrief | null;
  /** `writing`: another reader's request is writing it; ask again shortly. */
  state: 'done' | 'writing' | 'idle';
}

export interface WriteBriefDependencies {
  store: NewsStore;
  callModel: NewsModelCall;
  model: string;
  dailyLimit: number;
  now?: () => number;
}

/**
 * The stock's summary, written now if it has to be and nobody else is.
 *
 * Safe to call as often as a page likes: the database decides who writes, how
 * often and how many a day. A failure leaves the previous summary in place.
 */
export async function writeSymbolBrief(symbol: string, userId: string, deps: WriteBriefDependencies): Promise<BriefAnswer> {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const stored = async () => visibleBrief(await store.brief(symbol), now());

  const stories = briefStories(await store.listBySymbols([symbol], NEWS_MAX_COUNT * NEWS_READ_MARGIN), now());
  if (stories.length < BRIEF_MIN_STORIES) return { brief: await stored(), state: 'idle' };
  const keys = briefStoryKeys(stories);
  const claim = await store.claimBrief(symbol, keys, {
    reader: createHash('sha256').update(`news-brief:${userId}`).digest('hex'),
    minSeconds: BRIEF_MIN_SECONDS, staleSeconds: STALE_SECONDS, retrySeconds: RETRY_SECONDS,
    readerLimit: BRIEF_READER_DAILY_LIMIT, dailyLimit: deps.dailyLimit,
  });
  if (claim.state !== 'claimed') {
    return { brief: await stored(), state: claim.state === 'writing' ? 'writing' : claim.state === 'current' ? 'done' : 'idle' };
  }

  const startedAt = now();
  const metered = (outcome: 'success' | 'error', extra: object) => recordProviderCall({
    provider: 'gemini', operation: 'news-brief', source: 'provider', outcome, durationMs: now() - startedAt, ...extra,
  });
  const failed = async (reason: string): Promise<BriefAnswer> => {
    console.warn(JSON.stringify({ event: 'news_brief_failed', symbol, reason }));
    await store.failBrief(symbol, claim.token);
    return { brief: await stored(), state: 'idle' };
  };
  let answer;
  try {
    answer = await deps.callModel(buildBriefPrompt(symbol, stories));
  } catch (cause) {
    const code = modelErrorCode(cause);
    metered('error', { errorCode: code, meta: { retryAfter: modelRetryAfter(cause) } });
    return failed(`gemini: ${code}`);
  }
  metered('success', { meta: { tokensIn: answer.inputTokens, tokensOut: answer.outputTokens } });
  const checked = checkBrief(answer.text, stories);
  if (!checked.ok) return failed(checked.reason);
  await store.completeBrief(symbol, claim.token, {
    storyKeys: keys, brief: checked.brief, model: deps.model, promptVersion: BRIEF_PROMPT_VERSION,
    inputTokens: answer.inputTokens, outputTokens: answer.outputTokens,
  });
  // Read back, so this reader sees the very row everybody else will.
  return { brief: await stored(), state: 'done' };
}
