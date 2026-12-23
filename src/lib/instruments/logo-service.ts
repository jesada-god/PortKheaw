import 'server-only';

import { serverEnv } from '@/src/config/env/server';
import { createAdminClient } from '@/src/lib/supabase/admin';
import { LogoFiles } from './logo-files';
import { createLogoSource } from './logo-source';
import { createSupabaseLogoStorage } from './logo-storage';
import { persistInstrumentLogos } from './logo-store';
import { isCurrentLogoFileUrl, isLogoFileUrl, logoFileUrl, parseLogoSymbol } from './logo-url';

let instance: LogoFiles | null = null;

/** `null` when this deployment has no service-role key, so nothing can be stored. */
export function getLogoFiles(): LogoFiles | null {
  if (instance) return instance;
  const client = createAdminClient();
  if (!client) return null;
  instance = new LogoFiles({
    storage: createSupabaseLogoStorage(client),
    source: createLogoSource(serverEnv.LOGO_DEV_SECRET_KEY),
    isKnownSymbol: async (symbol) => {
      const { data, error } = await client
        .from('market_instruments').select('symbol').eq('symbol', symbol).limit(1);
      return !error && (data ?? []).length > 0;
    },
    onStored: async (symbol, version) => {
      await persistInstrumentLogos([{ symbol, logoUrl: logoFileUrl(symbol, version) }]);
    },
    log: (entry) => console.info(JSON.stringify(entry)),
  });
  return instance;
}

/**
 * The address a page should draw for a symbol.
 *
 * A stored file is always addressed by our own versioned URL. Once a source is
 * configured every other symbol goes through our route too, which fetches on
 * first sight. With none configured, what the instrument master holds is
 * returned untouched, exactly as before this route existed.
 */
export function servedLogoUrl(symbol: string, persisted: string | null): string | null {
  if (isCurrentLogoFileUrl(persisted)) return persisted;
  const canonical = parseLogoSymbol(symbol);
  /*
   * An older preparation: ask without the version, because browsers were told to
   * keep the versioned address for 30 days and would never reach the new file.
   */
  if (isLogoFileUrl(persisted)) return canonical ? logoFileUrl(canonical) : persisted;
  if (persisted?.startsWith('/')) return persisted;
  return canonical && serverEnv.LOGO_DEV_SECRET_KEY ? logoFileUrl(canonical) : persisted;
}
