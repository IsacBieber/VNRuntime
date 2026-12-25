// Cross-version save compatibility, including partial and wrapped histories.
// Usage: node tests/core_compat.mjs old/vn.wasm new/vn.wasm
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WasmBackend } from '../lib/machine.mjs';
import { Builder, crc } from '../lib/ir.mjs';
import { Action as A, Fault as F, Op, Phase as P, Size, View as V } from '../lib/spec.mjs';
const files = process.argv.slice(2);
assert.equal(files.length, 2);
const modules = files.map(name => new WebAssembly.Module(fs.readFileSync(name)));
const stats = { tapes: 0, views: 0, records: 0, transitions: 0, saves: 0, restored: 0, rejected: 0 };
const crcRef = bytes => {
  let c = -1;
  for (let p = 0; p < bytes.length; ++p) {
    if (p >= 20 && p < 24) continue;
    c ^= bytes[p];
    for (let i = 0; i < 8; ++i) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
};
const src = Uint8Array.from({ length: 4129 }, (_, i) => (i * 97 + (i >>> 2)) & 255);
for (let i = 0; i < 4097; i += i < 160 ? 1 : 29) {
  const bytes = src.subarray(i & 7, (i & 7) + i);
  assert.equal(crc(bytes), crcRef(bytes));
}
const tape = seed => {
  const b = new Builder('sample' + seed, { hosts: ['score'] });
  b.mark('first', 'start');
  for (let i = 0; i < 614; i++) {
    const at = 'line' + i;
    if (i % 29 === 0) {
      b.image(at, (i + seed) % 8, 'bg', i, -i, i % 255);
      b.sound(at, Op.SE, 'click');
      b.emit(at, Op.RAND, 103);
      b.emit(at, Op.PUT, i % 64);
    }
    if (i % 47 === 2) {
      b.moves(
        at,
        Array.from({ length: ((seed + i) % 8) + 1 }, (_, layer) => ({
          layer,
          x: 100 - i,
          y: i - 255,
          time: 25 + layer * 3,
          opacity: (seed + i) % 256
        }))
      );
    }
    if (i % 37 === 9) {
      b.emit(at, Op.BACKLAY);
      b.image(at, seed % 8, 'fade', -20, 12);
      b.emit(at, Op.TRANS, 31);
    }
    if (i % 83 === 6) {
      b.emit(at, Op.CONST, -i);
      b.host('score', (i + 2) % 64, at);
    }
    if (i % 91 === 30) {
      b.choice(
        at,
        'choose',
        [
          { text: 'I', target: at },
          { text: 'II', target: at }
        ],
        i % 64
      );
      b.mark(at, at);
    }
    if ((i + seed) % 5 === 3) b.sound(at, Op.VOICE, 'voice' + (i % 4), i % 101);
    b.say(at, i % 7 ? '甲' : '', at + '·' + 'x'.repeat(seed + 1));
  }
  b.jump('again', Op.JUMP, 'start');
  return b.finish().bytes;
};
function pair(bytes) {
  const vms = modules.map(mod => new WasmBackend(mod, bytes));
  for (const vm of vms) assert.equal(vm.status, F.OK);
  const [old, next] = vms;
  function compare() {
    const a = old.read(false, 0);
    assert.deepEqual(next.read(false, 0), a);
    assert.equal(next.pc(), old.pc());
    const n = a[V.HISTORY];
    assert.deepEqual(next.read(true, n), old.read(true, n));
    stats.views++;
    stats.records += n;
    return a;
  }
  function step(action, value = 0, rc = F.OK, stale = false) {
    const f = compare();
    for (const vm of vms) assert.equal(vm.send(action, value, f[V.TOKEN] - Number(stale)), rc);
    stats.transitions++;
    if (rc) assert.deepEqual(compare(), f);
  }
  return { vms, compare, step };
}
for (let seed = 0; seed < 10; seed++) {
  const bytes = tape(seed);
  assert.equal(crcRef(bytes), new DataView(bytes.buffer).getUint32(20, true));
  const { vms, compare, step } = pair(bytes);
  stats.tapes++;
  step(A.START, seed);
  let lines = 0,
    cancelled = false;
  for (let guard = 0; guard < 3000 && lines < 627; ++guard) {
    const frame = compare();
    const phase = frame[V.PHASE];
    if (guard % 41 === 0) step(A.NEXT, 0, F.STALE, true);
    if (phase === P.TEXT || phase === P.CHOICE) {
      const saves = vms.map(v => v.save());
      assert.deepEqual(saves[0], saves[1]);
      stats.saves++;
      if (
        [0, 1, 7, 254, 255, 256, 257, 510, 511, 512, 513, 613].includes(lines) ||
        lines % 73 === 8 ||
        phase === P.CHOICE
      ) {
        for (let i = 0; i < 2; ++i) {
          const other = saves[1 - i];
          const vm = vms[i];
          assert.equal(vm.validate(other), F.OK);
          const bad = other.slice();
          bad[(lines * 71 + seed + 35) % bad.length] ^= 8;
          assert.notEqual(vm.validate(bad), F.OK);
          assert.notEqual(vm.restore(bad), F.OK);
          const invalid = other.slice();
          const view = new DataView(invalid.buffer);
          view.setUint32((6 + 2) * 4, 0, true);
          view.setUint32(20, crcRef(invalid), true);
          assert.equal(vm.restore(invalid), F.SAVE_STATE);
          assert.equal(vm.restore(other.subarray(1)), F.SAVE_FORMAT);
          assert.deepEqual(vm.read(false, 0), frame);
          assert.deepEqual(vm.save(), other);
          stats.rejected += 4;
          assert.equal(vm.restore(other), F.OK);
          assert.deepEqual(vm.save(), other);
          stats.restored++;
        }
        compare();
      }
      if (phase === P.TEXT) {
        lines++;
        step(A.NEXT);
      } else {
        step(A.PICK, 2, F.OPTION);
        step(A.PICK, seed % 2);
      }
    } else if (phase === P.TIMER) {
      step(A.TICK, 0, F.OPERAND);
      step(A.TICK, 7);
      step(A.SKIP);
    } else if (phase === P.HOST) {
      if (!cancelled) {
        step(A.CANCEL_HOST);
        cancelled = true;
      } else {
        step(A.REPLY, -32);
        cancelled = false;
      }
    } else throw Error('Unexpected phase ' + phase);
  }
  assert.equal(lines, 627);
}
assert.equal(Size.HISTORY, 256);
console.log(JSON.stringify(stats));
