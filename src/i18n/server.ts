import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { createClient } from '@/src/lib/supabase/server';
import { LANGUAGE_COOKIE, parseLanguage, type Language } from './language';

export interface RequestLanguage {
  language: Language;
  /** False when the account had to be asked, so the browser should keep the answer. */
  remembered: boolean;
}

/**
 * The language this page is shown in: this browser's choice, then the account's
 * saved one, then Thai. Any failure is Thai, which is the page as it was written.
 */
export const resolveRequestLanguage = cache(async (authenticated: boolean): Promise<RequestLanguage> => {
  const chosen = parseLanguage((await cookies()).get(LANGUAGE_COOKIE)?.value);
  if (chosen) return { language: chosen, remembered: true };
  if (!authenticated) return { language: 'th', remembered: true };
  try {
    const supabase = await createClient();
    // Row security already limits this to the reader's own row.
    const result = await supabase?.from('user_settings').select('language').maybeSingle();
    if (!result || result.error) return { language: 'th', remembered: true };
    return { language: parseLanguage(result.data?.language) ?? 'th', remembered: false };
  } catch {
    return { language: 'th', remembered: true };
  }
});
