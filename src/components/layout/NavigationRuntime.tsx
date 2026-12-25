'use client';

import { useEffect, useLayoutEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { withoutConsoleCode } from '@/src/lib/auth/paths';
import { commitNavigation } from '@/src/lib/navigation/history';

/** Marks the element that slides when a page opens. */
export const PAGE_CONTENT_ATTRIBUTE = 'data-page-content';

/** Tells the history rules when a route is on screen. Mounted once, in the root layout. */
export function NavigationRuntime() {
  const pathname = usePathname();
  const router = useRouter();

  useLayoutEffect(() => {
    commitNavigation(document.querySelector<HTMLElement>(`[${PAGE_CONTENT_ATTRIBUTE}]`));
  }, [pathname]);

  /*
   * The console's filter boxes are plain GET forms. Submitted natively each one
   * is a full page load and a new history entry; as a replace, filtering stays
   * on the same page.
   */
  useEffect(() => {
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.method !== 'get') return;
      const action = new URL(form.getAttribute('action') || window.location.pathname, window.location.href);
      if (action.origin !== window.location.origin || withoutConsoleCode(action.pathname) !== withoutConsoleCode(window.location.pathname)) return;
      event.preventDefault();
      const query = new URLSearchParams();
      new FormData(form, event.submitter).forEach((value, name) => {
        if (typeof value === 'string') query.append(name, value);
      });
      router.replace(`${window.location.pathname}?${query.toString()}`);
    };
    document.addEventListener('submit', onSubmit);
    return () => document.removeEventListener('submit', onSubmit);
  }, [router]);

  return null;
}
