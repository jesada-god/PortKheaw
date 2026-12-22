import { describe, expect, it } from 'vitest';
import { stripImageMetadata } from './image-metadata';

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));

function pngChunk(type: string, data: number[]): number[] {
  const length = data.length;
  return [
    (length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff,
    ...ascii(type), ...data, 0, 0, 0, 0,
  ];
}

describe('stripImageMetadata', () => {
  it('drops the EXIF APP1 segment from a JPEG and keeps the image data', () => {
    const exif = [0xff, 0xe1, 0x00, 0x08, ...ascii('Exif'), 0, 0];
    const quant = [0xff, 0xdb, 0x00, 0x04, 0x01, 0x02];
    const scan = [0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9];
    const input = bytes(0xff, 0xd8, ...exif, ...quant, ...scan);
    const output = stripImageMetadata(input, 'image/jpeg');
    expect(output).toEqual(bytes(0xff, 0xd8, ...quant, ...scan));
  });

  it('drops eXIf and text chunks from a PNG', () => {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ihdr = pngChunk('IHDR', [1, 2, 3]);
    const exif = pngChunk('eXIf', [9, 9]);
    const text = pngChunk('tEXt', ascii('GPS'));
    const iend = pngChunk('IEND', []);
    const output = stripImageMetadata(bytes(...signature, ...ihdr, ...exif, ...text, ...iend), 'image/png');
    expect(output).toEqual(bytes(...signature, ...ihdr, ...iend));
  });

  it('refuses a structure it cannot walk instead of storing it unstripped', () => {
    expect(stripImageMetadata(bytes(0xff, 0xd8, 0x00, 0x00), 'image/jpeg')).toBeNull();
    expect(stripImageMetadata(bytes(0x89, 0x50), 'image/png')).toBeNull();
  });
});
