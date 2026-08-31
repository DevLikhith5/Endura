// Crops public logo source to its content bounding box and downscales it.
//
// Usage: node scripts/crop-logo.mjs <input.png> <output.png> [maxWidth]

import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [, , inputPath, outputPath, maxWidthArg] = process.argv;
const maxWidth = Number(maxWidthArg) || 600;
const buf = readFileSync(resolve(inputPath));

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
const px = (x, y) => {
  const i = y * (stride + 1) + 1 + x * bpp;
  return {
    r: raw[i],
    g: raw[i + 1],
    b: raw[i + 2],
    a: colorType === 6 ? raw[i + 3] : 255,
  };
};

let minX = w,
  minY = h,
  maxX = 0,
  maxY = 0;
for (let y = 0; y < h; y += 1) {
  for (let x = 0; x < w; x += 1) {
    if (px(x, y).a > 40) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
}
const cw = maxX - minX + 1;
const ch = maxY - minY + 1;
const scale = Math.min(1, maxWidth / cw);
const nw = Math.round(cw * scale);
const nh = Math.round(ch * scale);

const out = Buffer.alloc(nw * nh * 4);
for (let y = 0; y < nh; y++) {
  for (let x = 0; x < nw; x++) {
    // box average over the source region (anti-aliases edges)
    const sx0 = minX + Math.floor((x / nw) * cw);
    const sx1 = Math.max(sx0, minX + Math.floor(((x + 1) / nw) * cw) - 1);
    const sy0 = minY + Math.floor((y / nh) * ch);
    const sy1 = Math.max(sy0, minY + Math.floor(((y + 1) / nh) * ch) - 1);
    let r = 0,
      g = 0,
      b = 0,
      a = 0,
      n = 0;
    for (let sy = sy0; sy <= sy1; sy++) {
      for (let sx = sx0; sx <= sx1; sx++) {
        const p = px(sx, sy);
        r += p.r * p.a;
        g += p.g * p.a;
        b += p.b * p.a;
        a += p.a;
        n++;
      }
    }
    const i = (y * nw + x) * 4;
    if (a > 0) {
      out[i] = Math.round(r / a);
      out[i + 1] = Math.round(g / a);
      out[i + 2] = Math.round(b / a);
      out[i + 3] = Math.round(a / n);
    }
  }
}

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(b) {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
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
const ihdrOut = Buffer.alloc(13);
ihdrOut.writeUInt32BE(nw, 0);
ihdrOut.writeUInt32BE(nh, 4);
ihdrOut[8] = 8;
ihdrOut[9] = 6;
const rawOut = Buffer.alloc(nh * (nw * 4 + 1));
for (let y = 0; y < nh; y++) {
  rawOut[y * (nw * 4 + 1)] = 0;
  out.copy(rawOut, y * (nw * 4 + 1) + 1, y * nw * 4, (y + 1) * nw * 4);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdrOut),
  chunk('IDAT', deflateSync(rawOut, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(resolve(outputPath), png);
console.log(`wrote ${outputPath} (${nw}x${nh}, ${png.length} bytes)`);
