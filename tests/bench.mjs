import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fromWasm, base64 } from '../lib/machine.mjs';
import { Action, Size } from '../lib/spec.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { crc } from '../lib/ir.mjs';
const vm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const windows = process.platform === 'win32';
const exe = windows ? 'out/host/bench.exe' : 'out/host/bench';
fs.mkdirSync('out/host', { recursive: true });
execFileSync('g++', [
  '-std=c++17',
  '-O3',
  '-Wall',
  '-Wextra',
  '-Werror',
  '-Icore',
  'tests/bench.cpp',
  'core/vn.cpp',
  ...(windows ? ['-static'] : []),
  '-o',
  exe
]);
const median = (n, task, rounds = 7) => {
  const list = [];
  for (let j = 0; j < rounds; j++) {
    const start = performance.now();
    for (let i = 0; i < n; i++) task();
    list.push(((performance.now() - start) * 1000) / n);
  }
  return +list.sort((a, b) => a - b)[Math.floor(rounds / 2)].toFixed(4);
};
const report = {
  host: os.cpus()[0].model,
  platform: os.platform(),
  node: process.version,
  description:
    'Median microseconds per operation. CPU only. Generated distinct lines and a jump. Seven batches except compilation (three warm batches).',
  rows: []
};
const tmp = fs.mkdtempSync('out/host/bench-');
try {
  for (const n of [1000, 10000, 100000]) {
    const src = [
      '*start',
      ...Array.from({ length: n }, (_, i) => '信号记录第 ' + i + ' 段。[p]'),
      '@jump target=*start'
    ].join('\n');
    const build = () => compileKAG(src, { namespace: 'micro' });
    const prog = build(),
      bytes = prog.bytes;
    const buildUs = median(1, build, 3);
    const crcUs = median(1, () => crc(bytes));
    assert.equal(new DataView(bytes.buffer).getUint32(20, true), crc(bytes));
    const file = path.join(tmp, 'loop.vnb');
    fs.writeFileSync(file, bytes);
    const native = JSON.parse(execFileSync(exe, [file], { encoding: 'utf8' }));
    const make = () => fromWasm(vm, prog);
    const openUs = median(1, make);
    const vmRaw = make();
    vmRaw.event(Action.START, 7);
    let token = vmRaw.frame.token;
    const advanceUs = median(40000, () => {
      if (vmRaw.backend.send(Action.NEXT, 0, token++)) throw Error('event');
    });
    vmRaw.refresh();
    assert.equal(token, vmRaw.frame.token);
    assert.equal(vmRaw.frame.history, Size.HISTORY);
    const m = make();
    m.event(Action.START, 7);
    const frameUs = median(10000, () => m.event(Action.NEXT));
    const captureUs = median(400, () => m.save());
    const snapshot = m.save();
    const base64Us = median(400, () => base64(snapshot));
    const restoreUs = median(400, () => m.restore(snapshot));
    assert.deepEqual(m.save(), snapshot);
    const row = {
      lines: n,
      bytes: bytes.length,
      compile: { buildUs, crcUs },
      native,
      wasm: { openUs, advanceUs, frameUs, captureUs, base64Us, restoreUs }
    };
    report.rows.push(row);
    console.log(JSON.stringify(row));
    fs.unlinkSync(file);
  }
} finally {
  fs.rmdirSync(tmp);
}
fs.writeFileSync('out/bench.json', JSON.stringify(report, null, 2) + '\n');
