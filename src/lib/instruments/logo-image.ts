import { createHash } from 'node:crypto';
import { LOGO_REVISION } from './logo-url';

/**
 * Turns whatever a logo source (or an operator) handed us into the one shape
 * the product stores: a 128x128 WebP that fills the circle `InstrumentLogo`
 * draws, with the artwork whole and undistorted. A logo on its own coloured tile
 * has that colour carried to the edge; any other is scaled by its real outline.
 *
 * Bump `LOGO_REVISION` when these rules change, so stored files are made again.
 *
 * No `server-only` here on purpose: `scripts/set-instrument-logo.ts` runs the
 * same normalisation outside a request, so a logo set by hand and one that was
 * fetched can never be prepared by two different rules.
 */

export const LOGO_SIZE = 128;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_PIXELS = 4096 * 4096;

/** How far from the centre artwork may reach; the circle's own edge is at 64. */
const ART_RADIUS = 56;

/** A coloured tile keeps roughly the proportions its owner drew, filling the circle. */
const MAX_TILE_GROWTH = 1.05;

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

interface Raster { data: Buffer; width: number; height: number }
type Colour = readonly [number, number, number];

function differs(data: Buffer, offset: number, colour: Colour, tolerance: number): boolean {
  return Math.abs(data[offset]! - colour[0]) > tolerance
    || Math.abs(data[offset + 1]! - colour[1]) > tolerance
    || Math.abs(data[offset + 2]! - colour[2]) > tolerance;
}

function opaqueShare({ data }: Raster): number {
  let opaque = 0;
  for (let offset = 3; offset < data.length; offset += 4) if (data[offset]! >= 250) opaque += 1;
  return opaque / (data.length / 4);
}

/**
 * The one colour a logo's own tile is painted in, or `null` when it has none.
 *
 * Read from the middle of each side, so a tile with rounded corners still
 * counts. Callers check first that the picture is a filled rectangle: a ring's
 * outermost pixels are one colour too, and it is not a tile.
 */
function tileColour({ data, width, height }: Raster): Colour | null {
  const samples: number[] = [];
  for (let x = Math.floor(width * 0.2); x < width * 0.8; x += 1) {
    samples.push(x * 4, ((height - 1) * width + x) * 4);
  }
  for (let y = Math.floor(height * 0.2); y < height * 0.8; y += 1) {
    samples.push(y * width * 4, (y * width + width - 1) * 4);
  }
  const middle = (channel: number) => samples
    .map((offset) => data[offset + channel]!)
    .sort((left, right) => left - right)[Math.floor(samples.length / 2)]!;
  const colour: Colour = [middle(0), middle(1), middle(2)];
  const strays = samples.filter((offset) => data[offset + 3]! < 250 || differs(data, offset, colour, 16));
  return strays.length <= samples.length * 0.05 ? colour : null;
}

interface Artwork { left: number; top: number; width: number; height: number; radius: number; disc: boolean }

/** Where the drawing is and how far it reaches, by its real outline rather than its box. */
function measureArtwork(
  { data, width, height }: Raster, isArt: (offset: number) => boolean,
): Artwork | null {
  let [left, right, top, bottom] = [width, -1, height, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isArt((y * width + x) * 4)) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;
  const centreX = (left + right) / 2;
  const centreY = (top + bottom) / 2;
  let radius = 0.5;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (isArt((y * width + x) * 4)) radius = Math.max(radius, Math.hypot(x - centreX, y - centreY));
    }
  }
  // A mark that is itself a disc may fill the circle: it has no corners to lose.
  let edge = 0;
  for (let step = 0; step < 72; step += 1) {
    const angle = (step / 72) * 2 * Math.PI;
    const x = Math.round(centreX + Math.cos(angle) * radius * 0.94);
    const y = Math.round(centreY + Math.sin(angle) * radius * 0.94);
    if (x >= 0 && x < width && y >= 0 && y < height && isArt((y * width + x) * 4)) edge += 1;
  }
  return {
    left, top, width: right - left + 1, height: bottom - top + 1, radius, disc: edge >= 72 * 0.95,
  };
}

export async function normalizeLogoImage(
  input: Uint8Array,
  options: { allowWide?: boolean } = {},
): Promise<LogoImageResult> {
  if (input.byteLength === 0) return { ok: false, reason: 'empty' };
  if (input.byteLength > MAX_LOGO_BYTES) return { ok: false, reason: 'too-large' };

  const { default: sharp } = await import('sharp');
  const finish = (bytes: Buffer): LogoImageResult => ({
    ok: true,
    bytes,
    version: LOGO_REVISION + createHash('sha256').update(bytes).digest('hex').slice(0, 12),
  });
  try {
    const open = () => sharp(input, { limitInputPixels: MAX_LOGO_PIXELS });
    const metadata = await open().metadata();
    if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
      return { ok: false, reason: 'not-an-image' };
    }
    // Nothing here needs more detail than this, and the scans below read every pixel.
    const decoded = await open().rotate()
      .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const source: Raster = {
      data: decoded.data, width: decoded.info.width, height: decoded.info.height,
    };
    const visible = measureArtwork(source, (offset) => source.data[offset + 3]! >= 32);
    // A fully transparent picture is a valid file and no logo at all.
    if (!visible) return { ok: false, reason: 'not-an-image' };

    const raw = (raster: Raster) => sharp(raster.data, {
      raw: { width: raster.width, height: raster.height, channels: 4 },
    });
    const picture: Raster = {
      data: await raw(source).extract({
        left: visible.left, top: visible.top, width: visible.width, height: visible.height,
      }).raw().toBuffer(),
      width: visible.width,
      height: visible.height,
    };

    const filled = opaqueShare(picture) >= 0.9;
    const colour = filled ? tileColour(picture) : null;
    const drawing = colour && measureArtwork(
      picture, (offset) => picture.data[offset + 3]! >= 250 && differs(picture.data, offset, colour, 32),
    );
    const squarish = Math.max(picture.width, picture.height)
      <= Math.min(picture.width, picture.height) * 1.2;
    if (filled && !colour && squarish) {
      // A tile with a gradient or a photo: its background runs to the circle's edge.
      return finish(await raw(picture)
        .resize(LOGO_SIZE, LOGO_SIZE, { fit: 'cover' }).webp({ quality: 90 }).toBuffer());
    }

    // Without a drawing on a tile, the visible shape is itself the artwork.
    const art = drawing ?? { ...visible, left: 0, top: 0 };
    const paper = drawing && colour ? colour : null;
    const white = paper !== null && Math.min(...paper) >= 235;
    const aspect = Math.max(art.width / art.height, art.height / art.width);
    if (aspect > MAX_ASPECT_RATIO && (!paper || white) && !options.allowWide) {
      return { ok: false, reason: 'unreadable-shape' };
    }
    if (!paper) darkenLightInk(picture.data);

    const reach = art.disc && (!paper || white) ? LOGO_SIZE / 2 : ART_RADIUS;
    const fit = reach / art.radius;
    const natural = LOGO_SIZE / Math.max(picture.width, picture.height);
    const scale = paper && !white ? Math.min(fit, natural * MAX_TILE_GROWTH) : fit;
    const width = Math.min(LOGO_SIZE, Math.max(1, Math.round(art.width * scale)));
    const height = Math.min(LOGO_SIZE, Math.max(1, Math.round(art.height * scale)));
    const left = Math.floor((LOGO_SIZE - width) / 2);
    const top = Math.floor((LOGO_SIZE - height) / 2);
    const background = paper
      ? { r: paper[0], g: paper[1], b: paper[2], alpha: 1 }
      : { r: 0, g: 0, b: 0, alpha: 0 };
    const placed = await raw(picture)
      .extract({ left: art.left, top: art.top, width: art.width, height: art.height })
      .resize(width, height, { fit: 'fill' }).png().toBuffer();
    return finish(await sharp({
      create: { width: LOGO_SIZE, height: LOGO_SIZE, channels: 4, background },
    }).composite([{ input: placed, left, top }]).webp({ quality: 90 }).toBuffer());
  } catch {
    return { ok: false, reason: 'not-an-image' };
  }
}
