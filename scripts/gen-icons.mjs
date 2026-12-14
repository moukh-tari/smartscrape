import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'public/icons');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const teal = [14, 124, 134];
const amber = [242, 169, 59];
const white = [255, 255, 255];

function sample(fx, fy) {
  const r = 0.22;
  const dx = Math.max(r - fx, 0, fx - (1 - r));
  const dy = Math.max(r - fy, 0, fy - (1 - r));
  if (dx * dx + dy * dy > r * r) return null;
  const rows = [0.3, 0.5, 0.7];
  for (let i = 0; i < rows.length; i++) {
    if (Math.abs(fy - rows[i]) < 0.055) {
      if (fx > 0.22 && fx < 0.34) return i === 1 ? amber : white;
      if (fx > 0.42 && fx < 0.8 - i * 0.08) return white;
    }
  }
  return teal;
}

for (const size of [16, 32, 48, 128]) {
  const ss = 4;
  const buf = png(size, (x, y) => {
    let acc = [0, 0, 0, 0];
    for (let sy = 0; sy < ss; sy++) {
      for (let sx = 0; sx < ss; sx++) {
        const c = sample((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
        if (c) acc = [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2], acc[3] + 255];
      }
    }
    const n = ss * ss;
    const a = acc[3] / n;
    if (!a) return [0, 0, 0, 0];
    const k = acc[3] / 255;
    return [Math.round(acc[0] / k), Math.round(acc[1] / k), Math.round(acc[2] / k), Math.round(a)];
  });
  writeFileSync(resolve(outDir, `icon${size}.png`), buf);
}
console.log('Icons written to', outDir);
