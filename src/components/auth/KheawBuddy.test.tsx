// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordField } from './AuthField';
import { KheawBuddy } from './KheawBuddy';

vi.mock('next/image', () => ({ default: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Page({ busy = false, error }: { busy?: boolean; error?: string }) {
  return (
    <div data-auth-shell>
      <KheawBuddy greeting="สวัสดี" />
      <input name="email" autoComplete="email" />
      <PasswordField name="password" label="รหัสผ่าน" autoComplete="current-password" value="secret" onValueChange={() => {}} />
      {error ? <p role="alert">{error}</p> : null}
      <button type="submit" aria-busy={busy}>ส่ง</button>
    </div>
  );
}

const mood = () => container.querySelector('[data-mood-buddy]')!.getAttribute('data-mood-buddy');
const focus = (selector: string) => act(async () => { container.querySelector<HTMLElement>(selector)!.focus(); await vi.advanceTimersByTimeAsync(1); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const render = (element: React.ReactElement) => act(async () => { root.render(element); await vi.advanceTimersByTimeAsync(1); });

beforeEach(() => {
  vi.useFakeTimers();
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('KheawBuddy', () => {
  it('is delighted at the email field, then flustered and turned away at the password', async () => {
    await render(<Page />);
    expect(mood()).toBe('idle');
    await focus('[name="email"]');
    expect(mood()).toBe('watch');
    await focus('[name="password"]');
    expect(mood()).toBe('fluster');
    await wait(900);
    expect(mood()).toBe('away');
  });

  it('peeks only while the password is shown', async () => {
    await render(<Page />);
    await focus('[name="password"]');
    await wait(900);
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    await focus('button[aria-pressed]');
    await act(async () => { toggle.click(); await vi.advanceTimersByTimeAsync(1); });
    expect(mood()).toBe('peek');
    await act(async () => { toggle.click(); await vi.advanceTimersByTimeAsync(1); });
    expect(mood()).toBe('away');
  });

  it('waits while sending and worries when the attempt fails', async () => {
    await render(<Page busy />);
    expect(mood()).toBe('wait');
    await render(<Page error="รหัสผ่านไม่ถูกต้อง" />);
    expect(mood()).toBe('oops');
  });

  it('stays out of the way of assistive technology and the keyboard', async () => {
    await render(<Page />);
    const buddy = container.querySelector('[data-mood-buddy]')!;
    expect(buddy.getAttribute('aria-hidden')).toBe('true');
    expect(buddy.querySelector('button, a, input, [tabindex]')).toBeNull();
  });
});
