import { createHash } from 'node:crypto';

/**
 * Turns whatever a logo source (or an operator) handed us into the one shape
 * the product stores: a 128x128 WebP with the artwork whole, undistorted and
 * inside the circle `InstrumentLogo` draws around it.
 *
 * No `server-only` here on purpose: `scripts/set-instrument-logo.ts` runs the
 * same normalisation outside a request, so a logo set by hand and one that was
 * fetched can never be prepared by two different rules.
 */

export const LOGO_SIZE = 128;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_PIXELS = 4096 * 4096;

/** The artwork's diagonal must fit this, which is what keeps its corners inside the circle. */
const SAFE_DIAMETER = 118;

/**
 * Wider than this is a strip of lettering. At 36px it is about five pixels tall,
 * which is not a logo anybody can read, so the symbol's letter is shown instead
 * until somebody sets a square mark by hand.
 */
const MAX_ASPECT_RATIO = 5;

/** No SVG: it is a document that can carry script, and it is not what a source should send. */
const ALLOWED_FORMATS = new Set(['png', 'jpeg', 'webp', 'gif']);

export type LogoImageResult =
  | { ok: true; bytes: Buffer; version: string }
  | { ok: false; reason: 'empty' | 'too-large' | 'not-an-image' | 'unreadable-shape' };

/**
 * White lettering made for a dark page disappears on the white tile every logo
 * sits on. Only near-gray light pixels are turned dark, and only when they make
 * up a real share of a transparent logo; coloured artwork is never repainted.
 */
function darkenLightInk(pixels: Buffer): void {
  let visible = 0;
  let light = 0;
  const isLightInk = (offset: number) => {
    const r = pixels[offset]!;
    const g = pixels[offset + 1]!;
    const b = pixels[offset + 2]!;
    return Math.min(r, g, b) > 170 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
  };
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3]! < 32) continue;
    visible += 1;
    if (isLightInk(offset)) light += 1;
  }
  const transparent = pixels.length / 4 - visible;
  if (transparent < (pixels.length / 4) * 0.1 || light < visible * 0.4) return;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (!isLightInk(offset)) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      pixels[offset + channel] = 255 - pixels[offset + channel]!;
    }
  }
}

export async function normalizeLogoImage(
  input: Uint8Array,
  options: { allowWide?: boolean } = {},
): Promise<LogoImageResult> {
  if (input.byteLength === 0) return { ok: false, reason: 'empty' };
  if (input.byteLength > MAX_LOGO_BYTES) return { ok: false, reason: 'too-large' };

  const { default: sharp } = await import('sharp');
  try {
    const open = () => sharp(input, { limitInputPixels: MAX_LOGO_PIXELS });
    const metadata = await open().metadata();
    if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
      return { ok: false, reason: 'not-an-image' };
    }
    const decoded = await open().rotate().ensureAlpha().toColourspace('srgb').png().toBuffer();
    // Empty margin only: `trim` cuts what matches the corner pixel, so it is
    // applied to transparent margins and never to a logo's own solid tile.
    const corner = await sharp(decoded).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    const trimmed = corner[3] === 0
      ? await sharp(decoded).trim().png().toBuffer().catch(() => decoded)
      : decoded;

    const { data, info } = await sharp(trimmed).raw().toBuffer({ resolveWithObject: true });
    // A fully transparent picture is a valid file and no logo at all.
    let opaque = false;
    for (let offset = 3; offset < data.length && !opaque; offset += 4) opaque = data[offset]! >= 32;
    if (!opaque) return { ok: false, reason: 'not-an-image' };

    const aspect = Math.max(info.width / info.height, info.height / info.width);
    if (aspect > MAX_ASPECT_RATIO && !options.allowWide) {
      return { ok: false, reason: 'unreadable-shape' };
    }

    darkenLightInk(data);
    const scale = SAFE_DIAMETER / Math.hypot(info.width, info.height);
    const width = Math.max(1, Math.round(info.width * scale));
    const height = Math.max(1, Math.round(info.height * scale));
    const left = Math.floor((LOGO_SIZE - width) / 2);
    const top = Math.floor((LOGO_SIZE - height) / 2);
    const bytes = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .resize(width, height, { fit: 'fill' })
      .extend({
        left,
        top,
        right: LOGO_SIZE - width - left,
        bottom: LOGO_SIZE - height - top,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 90 })
      .toBuffer();
    return {
      ok: true,
      bytes,
      version: createHash('sha256').update(bytes).digest('hex').slice(0, 12),
    };
  } catch {
    return { ok: false, reason: 'not-an-image' };
  }
}
