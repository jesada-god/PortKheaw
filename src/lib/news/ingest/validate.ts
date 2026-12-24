import { z } from 'zod';
import { canonicalNewsSymbol } from '../symbols';
import { newsImpactSchema, type NewsSummary } from '../types';
import { sourceNumbers } from './numbers';

export const TITLE_MAX_CHARS = 90;

/** What a reader counts: a Thai consonant with its vowel and tone mark is one. */
function characterCount(value: string): number {
  return [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(value)].length;
}

const text = z.string().trim().min(1);
const optionalText = z.string().nullish().transform((value) => value?.trim() || null);
const basis = z.enum(['source', 'analysis']);

/** The model's answer. Stricter than the stored shape: this is where a bad one is refused. */
const modelAnswerSchema = z.object({
  title_th: text.refine((value) => characterCount(value) <= TITLE_MAX_CHARS, `title_th is over ${TITLE_MAX_CHARS} characters`),
  one_liner: text,
  what_happened: text,
  key_numbers: z.array(z.object({ label: text, value: text, context: optionalText })),
  why_it_matters: z.object({ text, basis }).nullable(),
  affected: z.array(z.object({ name: text, ticker: optionalText, direction: newsImpactSchema, reason: text, basis })),
  watch_next: z.array(text),
  overall_impact: newsImpactSchema,
  us_market_relevance: z.enum(['high', 'medium', 'low']),
});

export interface SummarySource {
  title: string;
  content: string;
  symbols: readonly string[];
  /** The prompt states it, so prose may repeat the date. */
  publishedAt: string;
  sourceDepth: 'full' | 'limited';
}

export type SummaryCheck =
  | { ok: true; summary: NewsSummary; removed: string[] }
  | { ok: false; reason: string };

/**
 * Turns the model's answer into a summary worth storing, or refuses it.
 *
 * `source_depth` is ours and overwrites whatever came back. Every figure in
 * `key_numbers` must exist in the story or the entry is removed. When there was
 * only a headline or a teaser to go on, the prose is held to the same rule,
 * because that is when a model is most tempted to fill the gap.
 */
export function checkNewsSummary(raw: string | undefined, source: SummarySource): SummaryCheck {
  let payload: unknown;
  try { payload = JSON.parse(raw ?? ''); } catch { return { ok: false, reason: 'answer is not JSON' }; }
  const parsed = modelAnswerSchema.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, reason: `schema: ${issue?.path.join('.') || 'root'} ${issue?.message ?? ''}`.trim() };
  }
  const answer = parsed.data;
  const story = `${source.title}\n${source.content}`;
  const numbers = sourceNumbers(story);
  const prose = sourceNumbers(`${story}\n${source.publishedAt.slice(0, 10).replace(/-/g, ' ')}`);
  const removed: string[] = [];
  const limited = source.sourceDepth === 'limited';

  if (limited) {
    for (const field of ['title_th', 'one_liner', 'what_happened'] as const) {
      if (prose.unsupported(answer[field])) return { ok: false, reason: `${field} has a number the story does not` };
    }
  }

  const keyNumbers = answer.key_numbers.flatMap((item) => {
    if (!numbers.has(item.value) || numbers.unsupported(item.label)) {
      removed.push(`key_numbers: ${item.label} = ${item.value}`);
      return [];
    }
    if (item.context && numbers.unsupported(item.context)) {
      removed.push(`key_numbers context: ${item.context}`);
      return [{ ...item, context: null }];
    }
    return [item];
  });
  const keep = (field: string, value: string) => {
    if (!limited || !prose.unsupported(value)) return true;
    removed.push(`${field}: ${value}`);
    return false;
  };

  const known = new Set(source.symbols.map(canonicalNewsSymbol));
  const affected = answer.affected.filter((item) => keep('affected', item.reason)).map((item) => {
    if (!item.ticker) return item;
    const ticker = canonicalNewsSymbol(item.ticker.replace(/^\$/, ''));
    const escaped = ticker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const named = known.has(ticker) || new RegExp(`(^|[^A-Za-z0-9])${escaped}([^A-Za-z0-9]|$)`).test(story);
    if (!named) removed.push(`affected ticker: ${ticker}`);
    return { ...item, ticker: named ? ticker : null };
  });

  return {
    ok: true,
    removed,
    summary: {
      ...answer,
      key_numbers: keyNumbers.slice(0, 8),
      why_it_matters: answer.why_it_matters && keep('why_it_matters', answer.why_it_matters.text) ? answer.why_it_matters : null,
      affected: affected.slice(0, 8),
      watch_next: answer.watch_next.filter((item) => keep('watch_next', item)).slice(0, 5),
      source_depth: source.sourceDepth,
    },
  };
}
