import { beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  getAccountPrivacyAction: vi.fn(),
  setAccountPrivacyAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/app/settings/privacy-actions', () => actions);

const { adoptAccountPrivacy, rememberPrivacyChoice } = await import('./privacy-sync');
const { useStore } = await import('@/src/store/useStore');

describe('the eye button follows the account', () => {
  beforeEach(() => {
    actions.getAccountPrivacyAction.mockReset();
    actions.setAccountPrivacyAction.mockClear();
    useStore.getState().setPrivacyMode(true);
  });

  it('adopts the choice made on another device', async () => {
    actions.getAccountPrivacyAction.mockResolvedValue({ hidden: false, updatedAt: '2026-12-24T00:00:00Z' });
    await adoptAccountPrivacy();
    expect(useStore.getState().privacyMode).toBe(false);
  });

  it('keeps the browser value when the account has none (signed out, or no column yet)', async () => {
    actions.getAccountPrivacyAction.mockResolvedValue(null);
    await adoptAccountPrivacy();
    expect(useStore.getState().privacyMode).toBe(true);
    actions.getAccountPrivacyAction.mockRejectedValue(new Error('offline'));
    await adoptAccountPrivacy();
    expect(useStore.getState().privacyMode).toBe(true);
  });

  it('does not let a slow read undo a press made while it was in flight', async () => {
    let answer: (value: unknown) => void = () => {};
    actions.getAccountPrivacyAction.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const reading = adoptAccountPrivacy();
    await new Promise((resolve) => setTimeout(resolve, 5));
    useStore.getState().setPrivacyMode(false);
    rememberPrivacyChoice(false);
    answer({ hidden: true, updatedAt: null });
    await reading;
    expect(useStore.getState().privacyMode).toBe(false);
    expect(actions.setAccountPrivacyAction).toHaveBeenCalledWith(false);
  });
});
