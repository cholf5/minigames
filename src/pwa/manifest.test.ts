import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface Manifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

const ROOT = process.cwd();
const readText = (relativePath: string) => readFileSync(resolve(ROOT, relativePath), 'utf8');
const manifest = JSON.parse(readText('public/manifest.webmanifest')) as Manifest;
const indexHtml = readText('index.html');

interface ParsedPng {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  raw: Buffer;
}

function parsePng(buffer: Buffer): ParsedPng {
  expect(buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  let sawIend = false;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
    }
    offset += 12 + length;
  }
  expect(sawIend).toBe(true);
  return { width, height, bitDepth, colorType, raw: inflateSync(Buffer.concat(idat)) };
}

function pixelAlpha(png: ParsedPng, x: number, y: number): number {
  const stride = png.width * 4 + 1; // RGBA + filter byte
  return png.raw[y * stride + 1 + x * 4 + 3];
}

function pixelRgb(png: ParsedPng, x: number, y: number): [number, number, number] {
  const stride = png.width * 4 + 1;
  const start = y * stride + 1 + x * 4;
  return [png.raw[start], png.raw[start + 1], png.raw[start + 2]];
}

describe('web app manifest', () => {
  it('declares installable app metadata', () => {
    expect(manifest.name).toBe('Mini Games Collection');
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.description.trim().length).toBeGreaterThan(10);
    expect(manifest.lang).toBe('zh-CN');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('uses relative URLs so it works under any BASE_PATH', () => {
    for (const value of [manifest.id, manifest.start_url, manifest.scope]) {
      expect(value.startsWith('/')).toBe(false);
      expect(value.startsWith('.')).toBe(true);
    }
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });

  it('references original PNG icons with valid sizes and purposes', () => {
    expect(manifest.icons.length).toBeGreaterThanOrEqual(4);
    const purposes = new Set(manifest.icons.map((icon) => icon.purpose ?? 'any'));
    expect(purposes.has('any')).toBe(true);
    expect(purposes.has('maskable')).toBe(true);

    const sizes = new Set(manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose ?? 'any'}`));
    expect(sizes.has('192x192:any')).toBe(true);
    expect(sizes.has('512x512:any')).toBe(true);
    expect(sizes.has('192x192:maskable')).toBe(true);
    expect(sizes.has('512x512:maskable')).toBe(true);

    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(icon.src.startsWith('/')).toBe(false);
      const file = resolve(ROOT, 'public', icon.src);
      expect(statSync(file).size).toBeGreaterThan(5000);
      const png = parsePng(readFileSync(file));
      expect(png.bitDepth).toBe(8);
      expect(png.colorType).toBe(6);
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(png.width).toBe(width);
      expect(png.height).toBe(height);
      // Center of the gamepad artwork is opaque and colored.
      const [r, g, b] = pixelRgb(png, width >> 1, height >> 1);
      expect(Math.max(r, g, b)).toBeGreaterThan(150);
      if (icon.purpose === 'maskable') {
        // Full-bleed background: all four corners are opaque.
        for (const [x, y] of [
          [0, 0],
          [width - 1, 0],
          [0, height - 1],
          [width - 1, height - 1],
        ]) {
          expect(pixelAlpha(png, x, y)).toBe(255);
        }
      } else {
        // Rounded "any" icon keeps transparent corners.
        expect(pixelAlpha(png, 0, 0)).toBe(0);
      }
    }
  });

  it('includes apple-touch-icon and links manifest and theme-color from index.html', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="./manifest.webmanifest" />');
    expect(indexHtml).toContain(
      '<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />',
    );
    expect(indexHtml).toContain('<meta name="theme-color" content="#0b0e17" />');
    expect(indexHtml).toContain('viewport-fit=cover');
    expect(indexHtml).toContain('<title>Mini Games Collection</title>');

    const touchFile = resolve(ROOT, 'public/icons/apple-touch-icon.png');
    expect(statSync(touchFile).size).toBeGreaterThan(5000);
    const png = parsePng(readFileSync(touchFile));
    expect(png.width).toBe(180);
    expect(png.height).toBe(180);
    // Apple touch icons must be opaque squares and the corners must be dark background.
    expect(pixelAlpha(png, 0, 0)).toBe(255);
    const [r, g, b] = pixelRgb(png, 0, 0);
    expect(Math.max(r, g, b)).toBeLessThan(60);
  });
});
