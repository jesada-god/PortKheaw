import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { z } from 'zod';
import Header from '@/src/components/layout/Header';
import { NewsReader } from '@/src/components/news/NewsReader';
import { readNews } from '@/src/lib/news/route';
import { getNewsStore } from '@/src/lib/news/store';

/**
 * One stored story. Reads the database only.
 *
 * Open to signed-out readers because the public stock page lists these stories.
 * Kept out of search engines: the text is our summary of somebody else's article.
 */
export const dynamic = 'force-dynamic';

const loadArticle = cache(async (id: string) =>
  z.uuid().safeParse(id).success ? readNews(getNewsStore, null, (store) => store.get(id)) : null);

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const article = await loadArticle((await params).id).catch(() => null);
  return { title: article ? article.titleTh ?? article.title : 'ข่าว', robots: { index: false, follow: false } };
}

export default async function NewsArticlePage({ params }: PageProps) {
  const article = await loadArticle((await params).id);
  if (!article) notFound();
  return (
    <div className="min-w-0">
      <Header title="ข่าว" backFallbackHref="/" />
      <div className="mx-auto w-full max-w-3xl min-w-0 p-4 md:p-8">
        <NewsReader article={article} />
      </div>
    </div>
  );
}
