import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('settings preferences contract', () => {
  it('offers all three motion modes and hides unfinished device settings', () => {
    const device = read('src/components/settings/DevicePreferences.tsx');
    expect(device).toContain('value="system"');
    expect(device).toContain('value="reduce"');
    expect(device).toContain('value="normal"');
    expect(device).not.toContain('Data Saver');
  });

  it('remembers the eye button both ways, as the same saved preference as settings', () => {
    const hook = read('src/hooks/usePortfolioPrivacy.ts');
    const runtime = read('src/components/layout/AppRuntime.tsx');
    const store = read('src/store/useStore.ts');
    // No page-local reveal any more: showing is saved exactly like hiding.
    expect(hook).not.toContain('temporarilyRevealed');
    expect(hook).toContain('setPrivacyMode(!privacyMode)');
    expect(runtime).toContain("event.key === 'nexora-ai-storage'");
    expect(store).toContain('privacyMode: true');
    expect(read('src/lib/privacy.ts')).toContain("'••••••'");
    expect(read('src/components/alerts/NotificationsClient.tsx')).toContain('maskedMessage(item, privacyMode)');
  });

  it('saves notification switches immediately and exposes a retry state', () => {
    const notifications = read('src/components/settings/NotificationPreferences.tsx');
    const devices = read('src/components/settings/DevicePreferences.tsx');
    const sharedSwitch = read('src/components/ui/Switch.tsx');
    const push = read('src/components/settings/PushPreferences.tsx');
    expect(notifications).toContain('saveNotificationToggleAction');
    expect(notifications).toContain('<PushPreferences />');
    expect(notifications).toContain("import { Switch } from '@/src/components/ui/Switch'");
    expect(devices).toContain("import { Switch } from '@/src/components/ui/Switch'");
    expect(notifications).toContain('grid-cols-[minmax(0,1fr)_auto]');
    expect(notifications).toContain('max-[360px]:grid-cols-1');
    expect(notifications).toContain('break-words');
    expect(sharedSwitch).toContain('box-border');
    expect(sharedSwitch).toContain('flex-none');
    expect(sharedSwitch).not.toContain('absolute');
    expect(sharedSwitch).not.toMatch(/-\w*margin|-[m][trblxy]?\-/);
    expect(notifications).toContain('บันทึกแล้ว');
    expect(notifications).toContain('ลองอีกครั้ง');
    expect(notifications).toContain('Asia/Bangkok (UTC+7)');
    expect(push).toContain('การแจ้งเตือนบนอุปกรณ์นี้');
    expect(push).toContain('เปิดการแจ้งเตือน');
    expect(push).toContain('ส่งการแจ้งเตือนทดสอบ');
    expect(push).toContain('พร้อมรับการแจ้งเตือน');
    expect(push).toContain('aria-live="polite"');
    expect(push).not.toContain('Web Push');
    expect(push).not.toContain('Browser Settings');
  });

  it('authenticates and validates every account-setting write', () => {
    const actions = read('app/settings/actions.ts');
    expect(actions).toContain('safeParse');
    expect(actions).toContain('client.auth.getUser()');
    expect(actions).not.toContain('formData.get(\'userId\')');
  });

  it('does not force the document wider than a 320px viewport', () => {
    const globals = read('app/globals.css');
    const bodyRule = globals.match(/body\s*\{[^}]*\}/)?.[0] ?? '';
    expect(bodyRule).toContain('overflow-x: hidden');
    expect(bodyRule).not.toMatch(/min-width:\s*320px/);
  });
});
