import { hideDataSources } from '@/src/lib/market-data/public-source';
import { IndustryDetailClient } from '@/src/components/industry/IndustryDetailClient';
import { loadIndustryDetail } from '@/src/lib/overview/service';
import { createClient } from '@/src/lib/supabase/server';
import { loadWatchlistChoices } from '@/src/lib/watchlist/choices';

export default async function IndustryDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const slug = decodeURIComponent((await params).slug);
  const [industry, watchlists] = await Promise.all([
    loadIndustryDetail(slug),
    createClient().then(loadWatchlistChoices),
  ]);
  return <IndustryDetailClient industry={hideDataSources(industry)} watchlists={watchlists} slug={slug} />;
}
