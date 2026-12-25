'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { adoptRecentStocks } from '@/src/components/stock-bubbles/current-stock';
import { LANGUAGE_COOKIE, LANGUAGE_COOKIE_MAX_AGE, parseLanguage } from '@/src/i18n/language';
import { useLanguage } from '@/src/i18n/LanguageProvider';
import { onAccountState, readAccountState, sendUnsaved, setAccountSignedIn, type AccountState } from '@/src/lib/account-state/client';
import { adoptDraft, DRAFT_ACCOUNT_KEY } from '@/src/lib/options-simulator/draft';
import { adoptOptionFee, OPTION_FEE_ACCOUNT_KEY } from '@/src/lib/portfolio/option-fee';
import { adoptDrawnLines, DRAWN_LINES_ACCOUNT_KEY } from '@/src/lib/stock-detail/drawn-lines';
import { useStore } from '@/src/store/useStore';

/** Puts what the account holds where each feature on this device keeps it. The theme listens for itself. */
function adopt(state: AccountState): void {
  try {
    if (state.has(OPTION_FEE_ACCOUNT_KEY)) adoptOptionFee(state.get(OPTION_FEE_ACCOUNT_KEY));
    if (state.has(DRAFT_ACCOUNT_KEY)) adoptDraft(state.get(DRAFT_ACCOUNT_KEY));
    for (const [key, value] of state) {
      if (key.startsWith(DRAWN_LINES_ACCOUNT_KEY)) adoptDrawnLines(key.slice(DRAWN_LINES_ACCOUNT_KEY.length), value);
    }
  } catch { /* storage is blocked: this device keeps nothing, as before */ }
  // Loaded on demand: most pages have no chart.
  if (state.has('chart')) {
    void import('@/src/components/stock/chart/technical/useChartPreferences')
      .then(({ adoptChartPreferences }) => adoptChartPreferences(state.get('chart')))
      .catch(() => { /* read again on the next visit */ });
  }
  const motion = state.get('motion');
  if (motion === 'system' || motion === 'reduce' || motion === 'normal') useStore.getState().setMotionPreference(motion);
  adoptRecentStocks(state.get('recent-stocks'));
}

/** How long the router gets to show a new language by itself. */
const ROUTER_MS = 1_200;

const languageCookie = () => parseLanguage(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=(\\w+)`).exec(document.cookie)?.[1]);

/** Keeps this device and the account in step. Mounted once, in the root layout. */
export function AccountSync({ authenticated }: { authenticated: boolean }) {
  const router = useRouter();
  const language = useLanguage();
  const latest = useRef({ router, language });
  useEffect(() => { latest.current = { router, language }; }, [router, language]);

  useEffect(() => {
    setAccountSignedIn(authenticated);
    if (!authenticated) return;
    const stop = onAccountState(adopt);
    let reload: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const shown = languageCookie();
      const saved = parseLanguage(await readAccountState());
      // A cookie that moved meanwhile is a language just chosen here.
      if (!saved || !shown || saved === shown || languageCookie() !== shown) return;
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${LANGUAGE_COOKIE}=${saved}; Path=/; Max-Age=${LANGUAGE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
      latest.current.router.refresh();
      // The router sometimes holds the new page without showing it.
      reload = setTimeout(() => { if (latest.current.language !== saved) window.location.reload(); }, ROUTER_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void sendUnsaved(true);
      else if (navigator.onLine) void read();
    };
    void read();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); clearTimeout(reload); document.removeEventListener('visibilitychange', onVisibility); };
  }, [authenticated]);

  return null;
}
