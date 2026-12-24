'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { goBack } from '@/src/lib/navigation/history';

/** Every back control in the app. `parent` overrides the route's own parent page. */
export function BackButton({ parent, label, className, children }: {
  parent?: string;
  /** Accessible name, when the content is only an icon. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <button type="button" aria-label={label} className={className} onClick={() => goBack(router, parent)}>
      {children}
    </button>
  );
}
