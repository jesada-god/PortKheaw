import Header from '@/src/components/layout/Header';
import { SearchClient } from '@/src/components/search/SearchClient';
import { createClient } from '@/src/lib/supabase/server';
import { loadWatchlistChoices } from '@/src/lib/watchlist/choices';

/**
 * Search is a way to get somewhere, so the page's only server work is the one
 * thing the browser cannot know: which lists the reader has and what is in them. The
 * search itself still runs against the existing endpoint from the client, one
 * debounced request per settled query.
 */
export default async function SearchPage() {
  const watchlists = await loadWatchlistChoices(await createClient());

  return <div>
    <Header title="ค้นหา" subtitle="พิมพ์ชื่อบริษัทหรือ Symbol" />
    <SearchClient watchlists={watchlists} />
  </div>;
}
