/**
 * The operator's quick-unlock PIN: six digits, on one device.
 *
 * It works like a phone. The authenticator app opens the console once in a
 * session; after `ADMIN_FACTOR_MAX_AGE_SECONDS` the console locks, and the PIN
 * reopens it on the device it was set on. The PIN is never a first factor or a
 * second one: a session that has not presented the app is still `aal1`, and
 * neither this module nor the database accepts a PIN for it.
 *
 * Two signed, `httpOnly` cookies and no table:
 *
 *   * the **device** cookie holds a keyed digest of the PIN. The key stays on the
 *     server, so a copied cookie cannot be tried against a million PINs offline;
 *     every guess has to go through the counted server action.
 *   * the **unlock** cookie says this session was unlocked and when. It names the
 *     session, so it is worth nothing in another one.
 *
 * Runtime-agnostic, because middleware reads the unlock cookie as well.
 */

export const ADMIN_PIN_COOKIE = 'pk_admin_pin';
export const ADMIN_UNLOCK_COOKIE = 'pk_admin_unlock';

const PIN = /^\d{6}$/;
const STEPS = ['01234567890', '09876543210'];

type Purpose = 'device' | 'unlock' | 'pin';
interface DeviceRecord { u: string; salt: string; digest: string }
interface UnlockRecord { u: string; s: string; at: number }

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** One key per purpose, so a value signed for one can never pass as another. */
async function keyFor(purpose: Purpose): Promise<CryptoKey | null> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) return null;
  return crypto.subtle.importKey(
    'raw', encoder.encode(`portkheaw:admin-pin:${purpose}:v1:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  );
}

async function seal(purpose: Purpose, record: DeviceRecord | UnlockRecord): Promise<string | null> {
  const key = await keyFor(purpose);
  if (!key) return null;
  const body = toBase64Url(encoder.encode(JSON.stringify(record)));
  return `${body}.${toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body))))}`;
}

async function open<T>(purpose: Purpose, value: string | null | undefined): Promise<T | null> {
  if (!value) return null;
  const [body, signature, extra] = value.split('.');
  if (!body || !signature || extra !== undefined) return null;
  try {
    const key = await keyFor(purpose);
    if (!key || !(await crypto.subtle.verify('HMAC', key, fromBase64Url(signature), encoder.encode(body)))) return null;
    return JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as T;
  } catch {
    return null;
  }
}

const pinMessage = (userId: string, salt: string, pin: string) => encoder.encode(`${userId}|${salt}|${pin}`);

/** Why a PIN cannot be used, or null. The common guesses are refused outright. */
export function describePinProblem(pin: string): string | null {
  if (!PIN.test(pin)) return 'รหัสต้องเป็นตัวเลข 6 หลัก';
  const repeats = [1, 2, 3].some((size) => pin === pin.slice(0, size).repeat(6 / size));
  if (repeats || STEPS.some((run) => run.includes(pin))) {
    return 'รหัสนี้เดาง่ายเกินไป กรุณาเลี่ยงเลขเรียงหรือเลขซ้ำ';
  }
  return null;
}

/** The device cookie for a new PIN, or null when this server has no key. */
export async function sealDevicePin(userId: string, pin: string): Promise<string | null> {
  const key = await keyFor('pin');
  if (!key) return null;
  const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const digest = toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, pinMessage(userId, salt, pin))));
  return seal('device', { u: userId, salt, digest });
}

/** Whether this device holds a PIN for this account. */
export async function deviceHasPin(cookie: string | null | undefined, userId: string): Promise<boolean> {
  return (await open<DeviceRecord>('device', cookie))?.u === userId;
}

export async function devicePinMatches(
  cookie: string | null | undefined, userId: string, pin: string,
): Promise<boolean> {
  const record = await open<DeviceRecord>('device', cookie);
  const key = await keyFor('pin');
  if (!key || record?.u !== userId || !PIN.test(pin)) return false;
  return crypto.subtle.verify('HMAC', key, fromBase64Url(record.digest), pinMessage(userId, record.salt, pin));
}

export async function sealUnlock(userId: string, sessionId: string, nowSeconds: number): Promise<string | null> {
  return seal('unlock', { u: userId, s: sessionId, at: nowSeconds });
}

/** When this session was last unlocked with the PIN, or null. */
export async function unlockedAt(
  cookie: string | null | undefined, userId: string, sessionId: string | null,
): Promise<number | null> {
  if (!sessionId) return null;
  const record = await open<UnlockRecord>('unlock', cookie);
  return record?.u === userId && record.s === sessionId && typeof record.at === 'number' ? record.at : null;
}
