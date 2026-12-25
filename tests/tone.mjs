import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createTone } from '../web/tone.mjs';
const bytes = fs.readFileSync('out/tone.wasm');
const mod = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const live = new WebAssembly.Instance(mod).exports;
assert.equal(live.memory.buffer.byteLength, 262144);
assert.equal(live.vn_tone(131076, 0, 0, 0), 0);
assert.equal(live.vn_tone(6, 0, 0, 0), 0);
assert.equal(live.vn_tone(0, 256, 0, 0), 0);
assert.equal(live.vn_tone(131072, 1, -2, 3), 1);
for (const source of [bytes, null, new Uint8Array(7)]) {
  const core = createTone(source);
  assert.equal(core.simd, source === bytes);
  for (const ArrayType of [Uint8Array, Uint8ClampedArray]) {
    for (const n of [0,1,5,1023,1024,1025,32767,32768,32769,65541,118007]) {
      for (const [r,g,b] of [[20,1,0],[-11,-11,0],[0,0,0],[255,-255,1],[-17,139,-89]]) {
        const data = new ArrayType(n * 4 + 3);
        for (let i=0; i<data.length; i++) data[i] = (i * 31 + (i >>> 2)) & 255;
        const expected = data.slice();
        for (let i=0; i<n*4; i++) expected[i+1] = Math.min(255, Math.max(0, data[i+1] + [r,g,b,0][i%4]));
        const part = data.subarray(1,1+n*4);
        assert.equal(core.shiftRGBA(part, r,g,b), part);
        assert.deepEqual(data,expected);
      }
    }
  }
  for (const v of [256,-256,NaN,1.2,Infinity]) assert.throws(()=>core.shiftRGBA(new Uint8Array(4),v,0,0));
  assert.throws(()=>core.shiftRGBA(new Uint8Array(3),1,2,3));
  assert.throws(()=>core.shiftRGBA(new Int8Array(4),1,2,3));
}
// Simulate a runtime trap after the scratch memory has already changed.
// A completed tile must not be shifted a second time on the scalar path.
const original = globalThis.WebAssembly;
try {
  for (const failedTile of [1, 2, 3]) for (const trap of [true, false]) {
    let calls = 0;
    globalThis.WebAssembly = {
      Module: original.Module,
      Instance: class {
        constructor(module) {
          const inner = new original.Instance(module).exports;
          this.exports = { ...inner, vn_tone(...args) {
            const result = inner.vn_tone(...args);
            if (++calls !== failedTile) return result;
            if (trap) throw new Error('simulated trap');
            return 0;
          }};
        }
      }
    };
    const hw = createTone(bytes);
    assert.equal(hw.simd, true);
    for (const View of [Uint8ClampedArray, Uint8Array]) {
      const data = new View(262156).fill(125);
      const region = data.subarray(1, data.length-3);
      const want = data.slice();
      createTone(null).shiftRGBA(want.subarray(1, want.length-3), 11, -36, 176);
      assert.equal(hw.shiftRGBA(region,11,-36,176),region);
      assert.deepEqual(data, want);
      assert.equal(hw.simd, false);
      assert.equal(calls, failedTile);
    }
  }
} finally {
  globalThis.WebAssembly = original;
}
console.log('PASS tone: Wasm SIMD, fallback, guards and alpha');
