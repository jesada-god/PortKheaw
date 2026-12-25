'use client';

import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { LANGUAGE_COOKIE, LANGUAGE_COOKIE_MAX_AGE, type Language } from './language';

const LanguageContext = createContext<Language>('th');

/** The language the page is shown in, for the few places that hold both versions of a text. */
export const useLanguage = (): Language => useContext(LanguageContext);

const revealPage = () => { document.documentElement.dataset.i18n = 'ready'; };

/**
 * Puts the chosen language on the page. Thai is how the product is written, so
 * with Thai this does nothing; the English dictionary is a separate download that
 * only an English reader makes.
 */
export function LanguageProvider({ language, remembered, children }: {
  language: Language;
  remembered: boolean;
  children: ReactNode;
}) {
  const shown = useRef<Language>(language);

  useEffect(() => {
    if (remembered) return;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=${LANGUAGE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  }, [language, remembered]);

  useEffect(() => {
    if (language === 'th') {
      // Back to the original text: a fresh page is simpler and safer than undoing every change.
      if (shown.current === 'en') window.location.reload();
      return;
    }
    shown.current = 'en';
    let stop: (() => void) | null = null;
    let cancelled = false;
    void Promise.all([import('./en.json'), import('./translate'), import('./dom-runtime')])
      .then(([dictionary, { createTranslator }, { startDomTranslation }]) => {
        if (cancelled) return;
        document.documentElement.lang = 'en';
        stop = startDomTranslation(createTranslator(dictionary.default as Record<string, string>), { onFirstPass: revealPage });
      })
      // Thai text is a working page; a hidden one is not.
      .catch(revealPage);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [language]);

  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}
