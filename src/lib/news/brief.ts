import 'server-only';
import { createHash } from 'node:crypto';
import { NEWS_MAX_COUNT, selectLatestNews } from './feed';
import type { StoredNews, SymbolBriefRecord } from './store';
import type { NewsBrief } from './types';

/*
 * When a stock's news summary is shown, and when it is out of date. Pure, and
 * free of the summariser, so the page that only reads can use it.
 */

const DAY_MS = 86_400_000;
export const BRIEF_MAX_AGE_MS = 7 * DAY_MS;
/** One story is already its own summary. */
export const BRIEF_MIN_STORIES = 2;
/** A stock with news all day is rewritten at most this often. */
export const BRIEF_MIN_SECONDS = 30 * 60;

export type BriefStory = StoredNews & { summary: NonNullable<StoredNews['summary']> };

/** The stories a summary is written from: the newest ten of the week that have been summarised. */
export function briefStories(stories: readonly StoredNews[], now: number): BriefStory[] {
  const usable = stories.filter((story): story is BriefStory =>
    story.summary !== null && now - Date.parse(story.publishedAt) <= BRIEF_MAX_AGE_MS);
  const byId = new Map(usable.map((story) => [story.id, story]));
  return selectLatestNews(usable, NEWS_MAX_COUNT).map((story) => byId.get(story.id)!);
}

/** One key per story and version of its text. */
export const briefStoryKeys = (stories: readonly BriefStory[]): string[] => stories.map((story) =>
  createHash('sha256').update(`${story.id}\n${JSON.stringify(story.summary)}`).digest('hex').slice(0, 24));

export function visibleBrief(record: SymbolBriefRecord, now: number): NewsBrief | null {
  return record.brief && now - Date.parse(record.brief.generated_at) <= BRIEF_MAX_AGE_MS ? record.brief : null;
}

/**
 * Whether it is worth asking for a new one. Only a story the summary has not
 * seen counts: one that merely grew too old changes nothing and costs nothing.
 */
export function briefDue(record: SymbolBriefRecord, stories: readonly BriefStory[], now: number): boolean {
  if (stories.length < BRIEF_MIN_STORIES) return false;
  if (!record.brief) return true;
  if (now - Date.parse(record.brief.generated_at) < BRIEF_MIN_SECONDS * 1_000) return false;
  const seen = new Set(record.storyKeys);
  return briefStoryKeys(stories).some((key) => !seen.has(key));
}
