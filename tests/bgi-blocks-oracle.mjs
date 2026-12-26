// Differential checks against an optional, locally supplied VM. This module
// creates its own instruction streams and does not load stories, saves or UI.
import { createContext, runInContext } from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compileBlocks, runBlock } from '../lib/bgi-blocks.mjs';

const context = createContext({ window: {} }, { codeGeneration: { strings: false, wasm: false } });
const source = process.env.VN_BGI_SOURCE;
if (!source) throw Error('Optional host comparison requires VN_BGI_SOURCE pointing to a compatible BgiVM folder.');
runInContext(fs.readFileSync(path.join(source, 'vm.js'), 'utf8'), context, { filename: 'vm.js' });
const VM = context.window.BgiVM;
const ops = 'add sub mul div mod eq neq lt leq gt geq bool_and bool_or bool_zero'.split(' ');
let seed = 31981, checked = 0, stops = 0;
function choose(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed >>> 8) % n;
}
function number() {
  const edge = [0, -0, 1, -3, 0.125, 1e250, -1e-300, 2147483648, -4294967295];
  return choose(2) ? edge[choose(edge.length)] : choose(4096) - 2048;
}
function op() {
  switch (choose(13)) {
    case 0: case 1: case 2: return { t: 'd', v: number() };
    case 3: return { t: 's', v: 'input' };
    case 4: return { t: 'o', v: 'dest' };
    case 5: return { t: 'lb' };
    case 6: return { t: 'bo', v: choose(47) - 24 };
    case 7: return { t: 'dbg' };
    case 8: return { t: 'line' };
    default: return { t: 'ar', op: ops[choose(ops.length)] };
  }
}
const programs = Number(process.env.VN_BGI_CASES ?? 1024);
assert(Number.isSafeInteger(programs) && programs > 0, 'VN_BGI_CASES must be a positive integer');
for (let sample = 0; sample < programs; sample++) {
  const insns = Array.from({length: 5 + choose(112)}, op);
  let bytes = 0;
  const spans = insns.map(() => {
    const p = bytes, size = 1 + choose(11);
    bytes += size;
    return [p, size];
  });
  const barrier = (_, i) => i % 23 === 7;
  const plan = compileBlocks(insns, spans, bytes, barrier);
  assert(plan);
  const original = new VM(), fast = new VM();
  original.load({insns, labels:{}, commuTargets:{}});
  fast.load({insns, labels:{}, commuTargets:{}});
  original.localBase = fast.localBase = choose(250);
  original.stack = [Number.NaN, -Infinity, Infinity, 'string', -0, number(), number()];
  if (sample >= 1024) original.stack.length = choose(original.stack.length + 1);
  fast.stack = original.stack.slice();
  const sameStack = fast.stack;
  while (original.ip < insns.length) {
    const start = original.ip, budget = 1 + choose(16);
    const until = choose(3) ? bytes : Math.min(bytes, spans[start][0] + choose(48));
    const n = runBlock(plan, fast, budget, until);
    let expected = 0;
    while (expected < budget && original.ip < insns.length && !barrier(insns, original.ip)) {
      const [offset, size] = spans[original.ip];
      if (offset + size > until) break;
      assert.equal(original.step(), 'ok');
      ++expected;
    }
    assert.equal(fast.stack, sameStack);
    assert.equal(n, expected);
    assert.equal(fast.ip, original.ip);
    assert.deepEqual(fast.stack, original.stack);
    assert.equal(fast.localBase, original.localBase);
    checked += n;
    if (!n) {
      assert.equal(start, fast.ip);
      assert.equal(original.step(), 'ok');
      assert.equal(fast.step(), 'ok');
      stops++;
    }
  }
  assert.equal(fast.step(), 'end');
  assert.deepEqual(fast.stack, original.stack);
}
console.log('PASS:', programs, 'generated programs,',checked,'batched steps and',stops,'scalar stops');
