/**
 * Set a logo by hand, or take it back. A manual logo wins over a fetched one and
 * the periodic refresh never overwrites it.
 *
 *   npm run instruments:set-logo -- ONDS ./ondas-mark.png
 *   npm run instruments:set-logo -- ONDS --clear
 */

import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { LogoFiles } from '@/src/lib/instruments/logo-files';
import { createSupabaseLogoStorage } from '@/src/lib/instruments/logo-storage';
import { logoFileUrl, parseLogoSymbol } from '@/src/lib/instruments/logo-url';

async function main() {
  const [rawSymbol, argument] = process.argv.slice(2);
  const symbol = parseLogoSymbol(rawSymbol ?? '');
  if (!symbol || !argument) {
    throw new Error('usage: npm run instruments:set-logo -- SYMBOL <image file | --clear>');
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const pointTo = async (logoUrl: string | null) => {
    const { error } = await client.from('market_instruments')
      .update({ logo_url: logoUrl, metadata_updated_at: new Date().toISOString() })
      .eq('symbol', symbol);
    if (error) throw new Error(`could not update ${symbol}: ${error.message}`);
  };
  const files = new LogoFiles({
    storage: createSupabaseLogoStorage(client),
    source: null,
    isKnownSymbol: async () => true,
    onStored: (_symbol, version) => pointTo(logoFileUrl(symbol, version)),
  });

  if (argument === '--clear') {
    // Emptied first: with no fetched file to go back to, the row must not keep
    // naming the picture that was just withdrawn.
    await pointTo(null);
    await files.clearManual(symbol);
    console.log(`${symbol}: manual logo removed`);
    return;
  }
  const result = await files.setManual(symbol, await readFile(argument));
  if (!result.ok) throw new Error(`${argument} cannot be used: ${result.reason}`);
  console.log(`${symbol}: manual logo set, version ${result.version}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
