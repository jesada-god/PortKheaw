import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint } from './endpoint-policy';
import { matchesSignature } from '../support/attachments';

describe('push endpoint policy (SSRF)', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('accepts a browser push service: %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    'https://127.0.0.1:9443/audit',
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilnotify.windows.com/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
    'not a url',
    '',
  ])('refuses %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });

  it('is mirrored in the database', () => {
    const migration = readFileSync('supabase/migrations/202611260001_backend_security_hardening.sql', 'utf8');
    expect(migration).toContain('push_subscriptions_endpoint_policy');
    expect(migration).toContain('fcm\\.googleapis\\.com');
  });
});

describe('attachment signatures', () => {
  it('accepts real image headers and refuses a disguised file', () => {
    expect(matchesSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png')).toBe(true);
    expect(matchesSignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(matchesSignature(new TextEncoder().encode('<html><script>'), 'image/png')).toBe(false);
    expect(matchesSignature(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20]), 'image/webp')).toBe(false);
  });
});
