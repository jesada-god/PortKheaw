import { z } from 'zod';

export const newsImpactSchema = z.enum(['positive', 'negative', 'mixed', 'unclear']);
export type NewsImpact = z.infer<typeof newsImpactSchema>;

/**
 * One story as a list shows it.
 *
 * `title` is always the publisher's own headline. The three Thai fields arrive
 * together once the story has been summarised; without them the row shows the
 * original headline and links to the publisher.
 */
export const newsArticleSchema = z.object({
  id: z.string(), title: z.string().min(1), source: z.string().min(1),
  publishedAt: z.iso.datetime(), url: z.url().nullable(), imageUrl: z.url().nullable(),
  titleTh: z.string().optional(), oneLiner: z.string().optional(), impact: newsImpactSchema.optional(),
  symbols: z.array(z.string()), industries: z.array(z.string()).optional(),
});
const basisSchema = z.enum(['source', 'analysis']);

/** What the recent stories add up to. Written by the news job, one for everybody. */
export const newsOverviewSchema = z.object({
  headline: z.string().min(1), overview: z.string().min(1), overall_impact: newsImpactSchema,
  effects: z.array(z.object({
    area: z.string().min(1), direction: newsImpactSchema, text: z.string().min(1), basis: basisSchema,
    sources: z.array(z.object({ id: z.string(), title: z.string() })).min(1),
  })).min(1),
  watch_next: z.array(z.string()),
  story_count: z.number(),
  generated_at: z.string().transform((value) => new Date(value).toISOString()),
});
export type NewsOverview = z.infer<typeof newsOverviewSchema>;

/** What one stock's recent stories add up to. Written when first asked for, one for everybody. */
export const newsBriefSchema = z.object({
  headline: z.string().min(1), summary: z.string().min(1), overall_impact: newsImpactSchema,
  story_count: z.number(),
  generated_at: z.string().transform((value) => new Date(value).toISOString()),
});
export type NewsBrief = z.infer<typeof newsBriefSchema>;

export const newsPageSchema = z.object({ articles: z.array(newsArticleSchema), nextCursor: z.string().nullable(), overview: newsOverviewSchema.nullish() });
export type NewsArticle = z.infer<typeof newsArticleSchema>;
export type NewsPage = z.infer<typeof newsPageSchema>;

/** The stored summary: exactly what the reading page renders. */
export const newsSummarySchema = z.object({
  title_th: z.string().min(1),
  one_liner: z.string().min(1),
  what_happened: z.string().min(1),
  key_numbers: z.array(z.object({
    label: z.string().min(1), value: z.string().min(1), context: z.string().nullable(),
  })),
  why_it_matters: z.object({ text: z.string().min(1), basis: basisSchema }).nullable(),
  affected: z.array(z.object({
    name: z.string().min(1), ticker: z.string().nullable(),
    direction: newsImpactSchema, reason: z.string().min(1), basis: basisSchema,
  })),
  watch_next: z.array(z.string().min(1)),
  overall_impact: newsImpactSchema,
  us_market_relevance: z.enum(['high', 'medium', 'low']),
  source_depth: z.enum(['full', 'limited']),
});
export type NewsSummary = z.infer<typeof newsSummarySchema>;

/** One story as the reading page shows it. */
export interface NewsArticleDetail extends NewsArticle {
  summary: NewsSummary | null;
}
