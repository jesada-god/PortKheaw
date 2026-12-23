'use client';

import { useStore } from '@/src/store/useStore';
import { rememberPrivacyChoice } from '@/src/lib/privacy-sync';

/**
 * The eye button IS the saved preference — the same one as the
 * "ซ่อนยอดเงินและกำไรขาดทุน" switch in settings.
 *
 * It used to reveal values for the mounted page only, so a reader who chose to
 * see their balances had them hidden again on every refresh, while hiding was
 * remembered. Both directions are now remembered: on this browser, and — when
 * signed in — on the account, so the phone and the laptop agree (see
 * `privacy-sync`). Other tabs follow through the `nexora-ai-storage` storage
 * event that `AppRuntime` already listens to.
 *
 * Until the persisted store hydrates, `privacyMode` is `true` (see useStore),
 * so values never flash on load before the saved choice is read.
 */
export function usePortfolioPrivacy() {
  const privacyMode = useStore((state) => state.privacyMode);
  const setPrivacyMode = useStore((state) => state.setPrivacyMode);
  const visible = !privacyMode;

  function toggleVisibility() {
    setPrivacyMode(!privacyMode);
    rememberPrivacyChoice(!privacyMode);
  }

  return { privacyMode, visible, toggleVisibility };
}
