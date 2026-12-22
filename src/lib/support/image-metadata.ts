/**
 * Strip embedded metadata from an uploaded screenshot.
 *
 * Phone photos carry EXIF — including GPS coordinates, device serials and the
 * capture time — and a support attachment is read by operators. None of it is
 * needed to see a bug, so it is removed before a byte is stored.
 *
 * Done by walking the container format and dropping metadata blocks, not by
 * re-encoding: no pixel is touched, no dependency is added, and anything the
 * walker does not understand is refused (`null`) rather than stored with its
 * metadata intact.
 *
 *   JPEG  drop APP1 (EXIF/XMP), APP13 (IPTC/Photoshop), COM segments.
 *   PNG   drop eXIf, tEXt, zTXt, iTXt, tIME chunks.
 *   WebP  drop EXIF and XMP chunks and clear their VP8X flags.
 *   GIF   carries no positional metadata; comment/application extensions are
 *         left alone (they cannot hold EXIF GPS).
 */

export function stripImageMetadata(bytes: Uint8Array, mime: string): Uint8Array | null {
  try {
    switch (mime) {
      case 'image/jpeg': return stripJpeg(bytes);
      case 'image/png': return stripPng(bytes);
      case 'image/webp': return stripWebp(bytes);
      case 'image/gif': return bytes;
      default: return null;
    }
  } catch {
    return null;
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const JPEG_DROP = new Set([0xe1, 0xed, 0xfe]);

function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    // Fill bytes.
    if (marker === 0xff) { offset += 1; continue; }
    // Start of scan: the rest is entropy-coded image data plus EOI.
    if (marker === 0xda) {
      parts.push(bytes.subarray(offset));
      return concat(parts);
    }
    // Standalone markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(offset, offset + 2));
      return concat(parts);
    }
    if (offset + 4 > bytes.length) return null;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    if (!JPEG_DROP.has(marker)) parts.push(bytes.subarray(offset, offset + 2 + length));
    offset += 2 + length;
  }
  return null;
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 8) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!PNG_DROP.has(type)) parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === 'IEND') return concat(parts);
  }
  return null;
}

function stripWebp(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Uint8Array[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > bytes.length) return null;
    const chunk = bytes.subarray(offset, Math.min(end, bytes.length));
    if (type === 'VP8X') {
      const copy = new Uint8Array(chunk);
      // Clear the EXIF (0x08) and XMP (0x04) presence flags.
      copy[8] &= ~0x0c;
      chunks.push(copy);
    } else if (type !== 'EXIF' && type !== 'XMP ') {
      chunks.push(chunk);
    }
    offset = end;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 12));
  new DataView(header.buffer).setUint32(4, body.length + 4, true);
  return concat([header, body]);
}
