#!/usr/bin/env node
/**
 * Generates the original PWA / app icons in public/icons/ from the same vector language as
 * public/favicon.svg (dark rounded tile + violet-to-cyan gradient gamepad, white D-pad and
 * buttons). Pure Node (zlib only) so no image tooling or extra dependencies are required.
 *
 * Usage: node scripts/generate-icons.mjs   (or: pnpm icons)
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'public/icons');

const COLORS = {
  bgTop: [17, 24, 39], // #111827
  bgBottom: [7, 10, 18], // #070a12
  accentA: [139, 92, 246], // #8b5cf6
  accentB: [34, 211, 238], // #22d3ee
  white: [255, 255, 255],
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Signed distance to a rounded rectangle; negative inside. */
function roundedRectSdf(x, y, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(x - cx) - (halfW - radius);
  const qy = Math.abs(y - cy) - (halfH - radius);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - radius;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function blend(dst, rgb, alpha) {
  if (alpha <= 0) return;
  dst[0] += (rgb[0] - dst[0]) * alpha;
  dst[1] += (rgb[1] - dst[1]) * alpha;
  dst[2] += (rgb[2] - dst[2]) * alpha;
}

/**
 * Evaluates one point in the 64x64 design space and returns non-premultiplied RGBA (0..255).
 * `scale` shrinks the gamepad content around the center for maskable / touch icons.
 */
function samplePoint(x, y, { fullBleed, scale }) {
  // Background tile.
  if (!fullBleed) {
    if (roundedRectSdf(x, y, 32, 32, 32, 32, 16) > 0) return [0, 0, 0, 0];
  }
  const bgT = clamp01((x + y) / 128);
  let rgb = mix(COLORS.bgTop, COLORS.bgBottom, bgT);
  const color = [rgb[0], rgb[1], rgb[2], 255];

  // Soft brand glow behind the gamepad.
  const gd = Math.hypot(x - 32, y - 33.5);
  const glow = 0.16 * (1 - smoothstep(4, 34, gd));
  blend(color, mix(COLORS.accentA, COLORS.accentB, clamp01(x / 64)), glow);

  // Content coordinates (scaled around the center for safe zones).
  const cx = 32 + (x - 32) / scale;
  const cy = 32 + (y - 32) / scale;

  // Gamepad body: x 6..58, y 18..48, rx 13 (same proportions as favicon.svg).
  const bodySdf = roundedRectSdf(cx, cy, 32, 33, 26, 15, 13);
  if (bodySdf <= 0) {
    const t = clamp01(0.5 * ((cx - 6) / 52) + 0.5 * ((cy - 18) / 30));
    const bodyColor = mix(COLORS.accentA, COLORS.accentB, t);
    blend(color, bodyColor, 1);
    // Subtle top sheen and bottom depth for a polished, dimensional surface.
    const topSheen = 0.14 * (1 - smoothstep(0, 6, cy - 18));
    blend(color, COLORS.white, topSheen);
    const bottomShade = 0.08 * smoothstep(40, 48, cy);
    blend(color, [10, 12, 30], bottomShade);

    // D-pad (vertical + horizontal bars).
    const vPad = roundedRectSdf(cx, cy, 18, 33, 2, 5, 1.5);
    const hPad = roundedRectSdf(cx, cy, 18, 33, 5, 2, 1.5);
    if (vPad <= 0 || hPad <= 0) {
      blend(color, COLORS.white, 1);
    }
    // Action buttons.
    const b1 = Math.hypot(cx - 42, cy - 30) - 3;
    const b2 = Math.hypot(cx - 48, cy - 36) - 3;
    if (b1 <= 0) blend(color, COLORS.white, 1);
    if (b2 <= 0) blend(color, COLORS.white, 0.85);
  } else if (fullBleed && bodySdf < 4) {
    // Soft halo around the gamepad on full-bleed icons.
    const halo = 0.12 * (1 - smoothstep(0, 4, bodySdf));
    blend(color, mix(COLORS.accentA, COLORS.accentB, 0.5), halo);
  }

  return color;
}

function renderIcon(size, options) {
  const SS = 4;
  const samples = SS * SS;
  const data = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 64;
          const y = ((py + (sy + 0.5) / SS) / size) * 64;
          const c = samplePoint(x, y, options);
          const alpha = c[3] / 255;
          r += c[0] * alpha;
          g += c[1] * alpha;
          b += c[2] * alpha;
          a += alpha;
        }
      }
      const offset = (py * size + px) * 4;
      if (a > 0) {
        data[offset] = Math.round(r / a);
        data[offset + 1] = Math.round(g / a);
        data[offset + 2] = Math.round(b / a);
        data[offset + 3] = Math.round((a / samples) * 255);
      }
    }
  }
  return encodePng(size, size, data);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, payload) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length, 0);
  const typeAndPayload = Buffer.concat([Buffer.from(type, 'ascii'), payload]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndPayload), 0);
  return Buffer.concat([length, typeAndPayload, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ICONS = [
  { file: 'icon-192.png', size: 192, fullBleed: false, scale: 1 },
  { file: 'icon-512.png', size: 512, fullBleed: false, scale: 1 },
  { file: 'icon-maskable-192.png', size: 192, fullBleed: true, scale: 0.72 },
  { file: 'icon-maskable-512.png', size: 512, fullBleed: true, scale: 0.72 },
  { file: 'apple-touch-icon.png', size: 180, fullBleed: true, scale: 0.78 },
];

mkdirSync(OUT_DIR, { recursive: true });
for (const icon of ICONS) {
  const png = renderIcon(icon.size, { fullBleed: icon.fullBleed, scale: icon.scale });
  writeFileSync(resolve(OUT_DIR, icon.file), png);
  console.log(
    `generated public/icons/${icon.file} (${icon.size}x${icon.size}, ${png.length} bytes)`,
  );
}
