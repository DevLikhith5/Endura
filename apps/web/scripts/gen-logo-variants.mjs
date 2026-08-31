// Generates theme-ready logo variants from a source PNG.
//
// - logo-light.png: original artwork, cropped to the emblem region
// - logo-dark.png:  recolored for dark backgrounds — dark ink becomes
//   near-white, colored accents are boosted while keeping hue
//
// Usage: node scripts/gen-logo-variants.mjs <input.png>

import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const input = resolve(process.argv[2]);
const buf = readFileSync(input);

let off = 8;
const chunks = [];
while (off < buf.length) {
  const len = buf.readUInt32BE(off);
  const type = buf.toString('ascii', off + 4, off + 8);
  chunks.push({ type, data: buf.subarray(off + 8, off + 8 + len) });
  off += 12 + len;
}
const ihdr = chunks.find((c) => c.type === 'IHDR').data;
const w = ihdr.readUInt32BE(0);
const h = ihdr.readUInt32BE(4);
const colorType = ihdr[9];
const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
const stride = w * bpp;
const src = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++) {
  const row = y * (stride + 1) + 1;
  for (let x = 0; x < w; x++) {
    const i = y * w * 4 + x * 4;
    src[i] = raw[row + x * bpp];
    src[i + 1] = raw[row + x * bpp + 1];
    src[i + 2] = raw[row + x * bpp + 2];
    src[i + 3] = colorType === 6 ? raw[row + x * bpp + 3] : 255;
  }
}

// Emblem region (top block) — derived from analysis of the source art.
const REGIONS = [
  { name: 'light', x0: 64, y0: 0, x1: 704, y1: 148 },
  { name: 'dark', x0: 64, y0: 0, x1: 704, y1: 148 },
];

function recolorForDark(r, g, b, a) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const sat = mx - mn;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (a < 40) return [0, 0, 0, 0];
  if (sat < 70) {
    // neutral ink → light gray so it reads on dark surfaces
    return [244, 244, 245, a];
  }
  // colored accent → boost to a bright, saturated tone keeping hue
  const scale = mx > 0 ? 235 / mx : 1;
  return [
    Math.min(255, Math.round(r * scale)),
    Math.min(255, Math.round(g * scale)),
    Math.min(255, Math.round(b * scale)),
    a,
  ];
}

function encodePng(width, height, pixels) {
  const CRC_TABLE = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c;
  }
  const crc32 = (b) => {
    let c = -1;
    for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const i = Buffer.alloc(13);
  i.writeUInt32BE(width, 0);
  i.writeUInt32BE(height, 4);
  i[8] = 8;
  i[9] = 6;
  const rawOut = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    rawOut[y * (width * 4 + 1)] = 0;
    pixels.copy(rawOut, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', i),
    chunk('IDAT', deflateSync(rawOut, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const region of REGIONS) {
  const cw = region.x1 - region.x0;
  const ch = region.y1 - region.y0;
  const out = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = (y * cw + x) * 4;
      const j = ((region.y0 + y) * w + (region.x0 + x)) * 4;
      if (region.name === 'dark') {
        const [r, g, b, a] = recolorForDark(src[j], src[j + 1], src[j + 2], src[j + 3]);
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        out[i + 3] = a;
      } else {
        out[i] = src[j];
        out[i + 1] = src[j + 1];
        out[i + 2] = src[j + 2];
        out[i + 3] = src[j + 3];
      }
    }
  }
  const png = encodePng(cw, ch, out);
  const path = resolve(`public/logo-${region.name}.png`);
  writeFileSync(path, png);
  console.log(`wrote ${path} (${cw}x${ch}, ${png.length} bytes)`);
}
