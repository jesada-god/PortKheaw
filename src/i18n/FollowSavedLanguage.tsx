'use client';

import { useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { LANGUAGE_COOKIE, parseLanguage } from './language';
import { useLanguage } from './LanguageProvider';

const CHECK_MS = 250;
const WATCH_MS = 20_000;
/** How long the router gets to bring the new page by itself. */
const ROUTER_MS = 1_200;

function savedLanguage() {
  return parseLanguage(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=(\\w+)`).exec(document.cookie)?.[1]);
}

/**
 * Sits in the form that saves the language. The answer to that form carries the new
 * choice as a cookie, but the router does not always redraw the root layout for it,
 * and a language that only sometimes changes is a broken one. So once the saved
 * language and the one on screen disagree, and stay that way, the page is loaded again.
 */
export function FollowSavedLanguage() {
  const { pending } = useFormStatus();
  const shown = useLanguage();
  const [submittedAt, setSubmittedAt] = useState(0);
  if (pending && !submittedAt) setSubmittedAt(1);

  useEffect(() => {
    if (!submittedAt) return;
    const startedAt = Date.now();
    let differsSince = 0;
    const timer = setInterval(() => {
      const saved = savedLanguage();
      if (saved && saved !== shown) {
        differsSince ||= Date.now();
        if (Date.now() - differsSince < ROUTER_MS) return;
        clearInterval(timer);
        window.location.reload();
      } else if (Date.now() - startedAt > WATCH_MS) {
        clearInterval(timer);
        setSubmittedAt(0);
      }
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [submittedAt, shown]);

  return null;
}
