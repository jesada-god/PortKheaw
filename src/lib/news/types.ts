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
export const newsPageSchema = z.object({ articles: z.array(newsArticleSchema), nextCursor: z.string().nullable() });
export type NewsArticle = z.infer<typeof newsArticleSchema>;
export type NewsPage = z.infer<typeof newsPageSchema>;

const basisSchema = z.enum(['source', 'analysis']);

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
