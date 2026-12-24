// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Header from './Header';

const router = vi.hoisted(() => ({
  back: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  router.back.mockReset();
  router.replace.mockReset();
  router.push.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({
    json: async () => ({ count: 0 }),
  })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Header back navigation', () => {
  const press = async (props: Record<string, unknown>) => {
    await act(async () => root.render(<Header title="หน้า" {...props} />));
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="ย้อนกลับ"]')!.click());
  };

  it('goes to the route\'s parent when nothing in the app came before, whatever history.length says', async () => {
    // Another site's pages count here, so the length must not be read as "there is a page to go back to".
    window.history.pushState(null, '', '/tools/stock-planner');
    expect(window.history.length).toBeGreaterThan(1);
    await press({ back: true });
    expect(router.replace).toHaveBeenCalledWith('/tools');
    expect(router.back).not.toHaveBeenCalled();
  });

  it('lets a page that shares its route name another parent', async () => {
    window.history.replaceState(null, '', '/stock/VIX');
    await press({ back: '/' });
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('renders the full alert title, a 44px back target, and hides secondary actions first on narrow screens', async () => {
    await act(async () => root.render(
      <Header title="การแจ้งเตือนราคา" back />,
    ));
    const back = container.querySelector<HTMLButtonElement>('button[aria-label="ย้อนกลับ"]')!;
    const title = Array.from(container.querySelectorAll('h2'))
      .find((heading) => heading.textContent === 'การแจ้งเตือนราคา')!;
    const profile = container.querySelector<HTMLButtonElement>('button[aria-label="โปรไฟล์"]')!;
    const actions = profile.parentElement?.parentElement;

    expect(back.className).toContain('min-h-11');
    expect(back.className).toContain('min-w-11');
    expect(back.className).toContain('focus-visible:ring-2');
    expect(title.textContent).toBe('การแจ้งเตือนราคา');
    expect(title.className).toContain('whitespace-nowrap');
    expect(title.className).not.toContain('truncate');
    expect(actions?.className).toContain('hidden sm:flex');
  });
});

describe('Header layout with a back control', () => {
  it('drops the brand lockup, which would sit between the arrow and the title', async () => {
    const lockups = () => container.querySelectorAll('.brand-lockup').length;
    await act(async () => root.render(<Header title="ปฏิทินเศรษฐกิจ" />));
    expect(lockups()).toBeGreaterThan(0);
    await act(async () => root.render(<Header title="ปฏิทินเศรษฐกิจ" back />));
    expect(lockups()).toBe(0);
  });
});
