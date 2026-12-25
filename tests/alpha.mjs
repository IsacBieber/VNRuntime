import fs from 'node:fs';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { alphaBounds } from '../tools/alpha.mjs';
const u32 = n => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const chunk = (name, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
};
const png = (rows, extra = '', flags = [8, 6, 0, 0, 0]) => {
  const payload = deflateSync(rows);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(17), u32(15), Buffer.from(flags)])),
    extra ? chunk(extra) : Buffer.alloc(0),
    chunk('IDAT', payload.subarray(0, 6)),
    chunk('IDAT', payload.subarray(6)),
    chunk('IEND')
  ]);
};
const line = 17 * 4 + 1;
const raw = Buffer.alloc(15 * line);
for (let j = 4; j <= 9; j++)
  for (let i = 3; i <= 7; i++) raw[j * line + 4 * i + 4] = ((i * 11 + j * 31) % 250) + 1;
raw[4 * line + 4 * 3 + 4] = 1;
for (let filter = 0; filter <= 4; filter++) {
  const rows = Buffer.from(raw);
  for (let y = 0; y < 15; y++) {
    rows[y * line] = filter;
    for (let x = 0; x < 17; x++) {
      const at = y * line + 4 * x + 4;
      const a = x ? raw[at - 4] : 0,
        b = y ? raw[at - line] : 0,
        c = x && y ? raw[at - line - 4] : 0;
      const distance = v => Math.abs(a + b - c - v);
      const nearest = [a, b, c].sort((u, v) => distance(u) - distance(v))[0];
      rows[at] -= [0, a, b, Math.floor((a + b) / 2), nearest][filter];
    }
  }
  assert.deepEqual(alphaBounds(png(rows)), [17, 15, 3, 4, 5, 6]);
}
const full = Buffer.alloc(15 * line, 255);
for (let y = 0; y < 15; y++) full[line * y] = 0;
const bad = png(raw);
bad[bad.length - 3] ^= 1;
const files = [
  bad,
  png(raw, 'acTL'),
  png(raw, 'eXIf'),
  png(raw, 'tRNS'),
  png(raw, '', [8, 6, 0, 0, 1]),
  png(raw, '', [8, 2, 0, 0, 0]),
  png(Buffer.alloc(15 * line)),
  png(full),
  png(raw.subarray(1)),
  png(Buffer.concat([raw, Buffer.alloc(1)])),
  png(raw).subarray(0, 29),
  Buffer.from('not png')
];
for (const file of files) assert.equal(alphaBounds(file), null);
const report = { filters: 5, fallbacks: files.length };
fs.writeFileSync('out/alpha.json', JSON.stringify(report, null, 2) + '\n');
console.log(report);
