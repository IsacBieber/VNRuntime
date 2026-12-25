// Identical input tape, with each version's own JS adapter and Wasm.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Builder } from '../lib/ir.mjs';
import { Op, Action as A } from '../lib/spec.mjs';
const [base, binary, repeats] = process.argv.slice(2);
const host = file => import(pathToFileURL(resolve(base, 'lib', file)));
const { fromWasm } = await host('machine.mjs');
const { crc } = await host('ir.mjs');
const module = new WebAssembly.Module(fs.readFileSync(binary));
const builder = new Builder('web-speed');
builder.mark('start', 'begin');
for (let i = 0; i < 12000; ++i) {
  const where = 'line' + i;
  if (i % 123 === 0) builder.image(where, i % 8, 'card', 7, -i);
  if (i % 11 === 5) builder.sound(where, Op.VOICE, 'voice', i % 101);
  if (i % 134 === 11) builder.sound(where, Op.SE, 'se');
  builder.say(where, i % 3 ? '甲' : '', '对话条目 ' + i);
}
builder.jump('end', Op.JUMP, 'begin');
const tape = builder.finish();
const make = () => fromWasm(module, tape);
function sample(id, count, setup, operation) {
  let expected;
  for (let pass = -2; pass < Number(repeats); ++pass) {
    const work = setup();
    const start = process.hrtime.bigint();
    const sum = operation(count, work);
    const ns = process.hrtime.bigint() - start;
    assert(Number.isInteger(sum));
    expected ??= sum;
    assert.equal(sum, expected);
    if (pass >= 0) console.log([id, count, sum, ns].join(' '));
  }
}
sample(
  'checkTape',
  8,
  () => tape.bytes,
  (n, bytes) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum = (sum + crc(bytes)) | 0;
    return sum;
  }
);
sample(
  'open12k',
  4,
  () => null,
  n => {
    let sum = 0;
    while (n--) sum += make().frame.token;
    return sum;
  }
);
function ready() {
  const vm = make();
  vm.event(A.START, 18);
  for (let i = 0; i < 300; ++i) vm.event(A.NEXT);
  return vm;
}
sample('fullFrame', 4000, ready, (n, vm) => {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const f = vm.event(A.NEXT);
    sum += f.text.length + f.history + f.steps + f.voice.volume + f.effects.length + f.layers[0].x;
  }
  return sum;
});
sample('history', 320, ready, (n, vm) => {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += vm.history()[i % 256].text.length;
  return sum;
});
sample('save', 600, ready, (n, vm) => {
  let sum = 0;
  for (let i = 0; i < n; ++i) sum += vm.save()[i];
  return sum;
});
sample('restore', 600, ready, (n, vm) => {
  const record = vm.save();
  let sum = 0;
  for (let i = 0; i < n; ++i) sum += vm.restore(record).history;
  return sum;
});
