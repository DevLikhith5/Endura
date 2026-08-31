// Generates public/og.png (1200x630) — a geometric, brand-consistent social
// preview. Zero dependencies: raw pixel painting + zlib PNG encoding.
//
// Usage: node scripts/gen-og.mjs

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const W = 1200;
const H = 630;
const EMERALD = [52, 211, 153];
const pixels = Buffer.alloc(W * H * 4);

function blend(x, y, [r, g, b], a) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 4;
  const na = a * 255;
  pixels[i] = pixels[i] + ((r - pixels[i]) * na) / 255;
  pixels[i + 1] = pixels[i + 1] + ((g - pixels[i + 1]) * na) / 255;
  pixels[i + 2] = pixels[i + 2] + ((b - pixels[i + 2]) * na) / 255;
  pixels[i + 3] = Math.min(255, pixels[i + 3] + na);
}

function fillRect(x0, y0, w, h, color, a) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) blend(x, y, color, a);
}

function fillCircle(cx, cy, r, color, a) {
  const x0 = Math.floor(cx - r - 1);
  const x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1);
  const y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = Math.min(1, Math.max(0, r - d + 0.5));
      if (cov > 0) blend(x, y, color, a * cov);
    }
  }
}

function strokeLine(x1, y1, x2, y2, width, color, a) {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, width / 2, color, a);
  }
}

// Vertical background gradient.
const TOP = [16, 16, 18];
const BOTTOM = [9, 9, 11];
for (let y = 0; y < H; y++) {
  const t = y / H;
  const c = [
    Math.round(TOP[0] + (BOTTOM[0] - TOP[0]) * t),
    Math.round(TOP[1] + (BOTTOM[1] - TOP[1]) * t),
    Math.round(TOP[2] + (BOTTOM[2] - TOP[2]) * t),
  ];
  fillRect(0, y, W, 1, c, 1);
}

// Faint dot grid.
for (let y = 64; y < H; y += 48) {
  for (let x = 64; x < W; x += 48) fillCircle(x, y, 1.4, [63, 63, 70], 0.4);
}

// Soft radial glow behind the motif.
fillCircle(645, 300, 260, EMERALD, 0.045);
fillCircle(645, 300, 150, EMERALD, 0.05);

// Node-graph motif.
const A = [520, 356];
const B = [645, 302];
const C = [780, 236];
strokeLine(A[0], A[1], B[0], B[1], 3, EMERALD, 0.9);
strokeLine(B[0], B[1], C[0], C[1], 3, EMERALD, 0.9);
for (const [x, y] of [A, B, C]) fillCircle(x, y, 21, EMERALD, 1);
fillCircle(A[0], A[1], 21, [9, 9, 11], 1);
fillCircle(B[0], B[1], 21, [9, 9, 11], 1);
fillCircle(C[0], C[1], 21, [9, 9, 11], 1);
for (const [x, y] of [A, B, C]) fillCircle(x, y, 13, EMERALD, 1);

// Rounded outer corners (r = 40). Each corner is cut to a quarter circle:
// pixels within the corner square (corner, corner + R) but outside the
// corner circle are removed.
const R = 40;
for (let y = 0; y < R; y++) {
  for (let x = 0; x < R; x++) {
    const quadrants = [
      [x, y, 0, 0],
      [W - 1 - x, y, W - 1, 0],
      [x, H - 1 - y, 0, H - 1],
      [W - 1 - x, H - 1 - y, W - 1, H - 1],
    ];
    for (const [px, py, cx, cy] of quadrants) {
      if (Math.hypot(px - cx, py - cy) > R) pixels[(py * W + px) * 4 + 3] = 0;
    }
  }
}

// --- PNG encoding ---

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const raw = Buffer.alloc(H * (W * 4 + 1));
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0; // filter: none
  pixels.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/og.png');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
