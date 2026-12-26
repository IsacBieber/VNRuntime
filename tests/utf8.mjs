import assert from 'node:assert/strict';
import { utf8ByteLength } from '../lib/utf8.mjs';

const encoder = new TextEncoder();
const stats = { total:0, bytes:0 };
function check(s) {
  const bytes = encoder.encode(s).length;
  assert.equal(utf8ByteLength(s), bytes, 'case ' + stats.total);
  assert.equal(bytes, Buffer.byteLength(s), 'reference ' + stats.total);
  stats.total++;
  stats.bytes += bytes;
}

// Boundary cases on both sides of the native encoder cutoff.
const sizes = [
  0, 1, 31, 127, 255, 2047, 8191, 65535,
  262141, 262142, 262143, 262144, 262145, 262146, 524288, 1048579
];
const tails = [
  '', '\x7f\x80\xff\u07ff\u0800\uffff', '\ud800\ud800\udbff\udfff\udfff', '\udc00\ud800',
  '\udbff\udc00', '\ud83d\ude01', '\ud800\udc00\u00ff\udfff', '\0"\n\r\t',
  'a字\u2028\u2029\u0300a', 'ヒロイン', '😺中😀a中🪐'
];
for (const size of sizes) {
  const pre = 'a'.repeat(size);
  for (const tail of tails) {
    check(pre + tail);
    check(tail + pre);
  }
}

// Exercise the dense path, split pairs and runs at the exact search budget.
for (const item of [
  '\u0080', '\u07ff', '国', '\ud800', '\udfff', '\ud800\udfff', 'a中',
  'a\ud800\udfff', 'x\udbff\udc00\ud800', 'a'.repeat(127) + '\u5b57',
  '\ud83d\udd8c\ufe0fa\0\t\n', 'a'.repeat(66) + '\u0800'.repeat(125)
]) {
  const s = item.repeat(Math.ceil(280000 / item.length));
  check(s);
  check(s.slice(0, -1));
  check(s.slice(1));
}
const all = Array.from({ length:65536 }, (_, i) => String.fromCharCode(i)).join('');
check(all.repeat(4));
check([...all].reverse().join('').repeat(4));

let seed = 751031;
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed;
}
const edges = [0, 34, 92, 127, 128, 129, 2047, 2048, 2049, 55295, 55296, 56319, 56320, 57343, 57344, 65535];
for (let i = 0; i < 120; i++) {
  const block = Array.from({ length:167 + (rand() % 801) },
    () => String.fromCharCode(i % 2 ? edges[rand() >>> 28] : rand() >>> 16)).join('');
  const unit = block + '-'.repeat(rand() % 254);
  const s = unit.repeat(Math.ceil(262145 / unit.length));
  check(s.slice(0, 262144 + rand() % 50));
  check(JSON.stringify({s}));
}
assert.equal(stats.total, 630);
for (const bad of [null, 0, false, Symbol(), {}, [], new String('a'), undefined]) {
  assert.throws(() => utf8ByteLength(bad), TypeError);
}
const Real = globalThis.TextEncoder;
let allocations = 0;
try {
  globalThis.TextEncoder = class extends Real {
    encode(text) { allocations++; return super.encode(text); }
  };
  for (const ch of ['a','一','😃','a😃','\udfff']) check(ch.repeat(262144));
  assert.equal(allocations, 0);
  assert(RegExp.input.length < 262144);
  check('a'.repeat(262143));
  assert.equal(allocations, 1);
  globalThis.TextEncoder = undefined;
  for (const value of ['','\ud800','\udc00','\ud800\udc00','é','a日😀b',all]) check(value);
} finally {
  globalThis.TextEncoder = Real;
}
assert.equal(stats.total, 643);
console.log('PASS', stats.total, 'UTF-8 length cases,', stats.bytes, 'bytes');
