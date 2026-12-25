import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { watchlistV2Enabled } from '@/src/config/features';
import type { Database } from '@/src/types/database';
import { WatchlistRepository } from './repository';
import type { WatchlistChoices } from './types';

/** Nobody signed in, or the lists could not be read: the star still works on the default list. */
const NO_CHOICES: WatchlistChoices = { lists: [], multiple: false };

/**
 * The lists a star or plus button can add to.
 *
 * While several lists are switched off this is the default list alone, so a reader is
 * never offered a list no screen would show them.
 */
export async function loadWatchlistChoices(client: SupabaseClient<Database> | null): Promise<WatchlistChoices> {
  if (!client) return NO_CHOICES;
  const repository = new WatchlistRepository(client);
  try {
    if (watchlistV2Enabled()) {
      const lists = await repository.memberships();
      return { lists: lists.map(({ id, name, symbols }) => ({ id, name, symbols })), multiple: true };
    }
    const { id, name, items } = await repository.getDefault();
    return { lists: [{ id, name, symbols: items.map((item) => item.symbol) }], multiple: false };
  } catch {
    return NO_CHOICES;
  }
}
