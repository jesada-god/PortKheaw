// @vitest-environment jsdom

import { startTransition, type ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { OpsShell } from '@/src/components/admin/ops/OpsShell';
import MainLayout from './MainLayout';

const path = vi.hoisted(() => ({ value: '/stock/AAPL' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.value, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./FloatingDock', () => ({ default: () => null }));
vi.mock('./AppRuntime', () => ({ AppRuntime: () => null }));

/** A server-rendered node as the browser receives it: its data arrives just after React first asks for it. */
function streamed(node: ReactNode): ReactNode {
  let chunk: (Promise<void> & { status?: string }) | null = null;
  return {
    $$typeof: Symbol.for('react.lazy'),
    _payload: { status: 'pending' },
    _init: () => {
      if (chunk?.status === 'fulfilled') return node;
      // React restarts the waiting element only if the chunk itself says it has arrived.
      chunk ??= Promise.resolve().then(() => { chunk!.status = 'fulfilled'; });
      throw chunk;
    },
  } as unknown as ReactNode;
}

// Already arrived: `renderToString` cannot wait, and the badges are not what is tested here.
const NO_COUNTS = Object.assign(Promise.resolve(null), { status: 'fulfilled', value: null });
const layout = (slot: (node: ReactNode) => ReactNode) => (
  <MainLayout authenticated isAdmin={path.value.startsWith('/admin')} banner={slot(<p>banner</p>)} announcement={slot(<p>news</p>)}>
    {path.value.startsWith('/admin') ? <OpsShell counts={NO_COUNTS}>{slot(<h1>page</h1>)}</OpsShell> : slot(<h1>page</h1>)}
  </MainLayout>
);

afterEach(() => { document.body.innerHTML = ''; });

it.each(['/stock/AAPL', '/login', '/admin-0123456789abcdef01234567/billing'])('keeps the server HTML of %s when its content is still loading', async (pathname) => {
  path.value = pathname;
  const container = document.body.appendChild(document.createElement('div'));
  container.innerHTML = renderToString(layout((node) => node));
  const heading = container.querySelector('h1');
  const mismatch = vi.fn();
  // As Next.js does it. Outside a transition React waits differently and the fault does not show.
  startTransition(() => { hydrateRoot(container, layout(streamed), { onRecoverableError: mismatch }); });
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  expect(mismatch).not.toHaveBeenCalled();
  expect(heading).not.toBeNull();
  expect(container.querySelector('h1')).toBe(heading);
});
