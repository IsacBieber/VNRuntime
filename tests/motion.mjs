import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Action as A, Op, Size as S } from '../lib/spec.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { compileBGI } from '../lib/bgi.mjs';
import { crc } from '../lib/ir.mjs';
import { sampleFrame } from '../lib/animation.mjs';
import { Timeline } from '../web/timeline.mjs';

const wasm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const config = { namespace: 'motion' };
const compile = s => compileKAG(s, config);
const init = [
  '[image layer=0 storage=a left=-32768 top=32767 opacity=0]',
  '[image layer=1 storage=b left=64 top=92 opacity=128]',
  '[image layer=2 storage=c left=0 top=12]'
].join('');
const a = '[move layer=0 time=981 path="(32767,-32768,254)"]';
const b = '[move layer=1 time=325 path="(-12,58,0)"]';
const c = '[move layer=2 time=0 path="(33,42,50)"]';
const scene = compile(init + '前[p]' + a + b + c + '[wm]后[p]');
const insns = [];
const arg = v => insns.push({ t: typeof v === 'number' ? 'd' : 's', v });
function cmd(name, ...args) {
  args.forEach(arg);
  arg(name);
  insns.push({ t: 'c' });
}
const say = s => {
  arg('');
  arg(s);
  insns.push({ t: 'p', n: 0 });
};
cmd('VN_Image', 1, 'a', -32768, 32767, 0);
cmd('VN_Image', 2, 'b', 64, 92, 128);
cmd('VN_Image', 3, 'c', 0, 12, 255);
say('前');
cmd('VN_MoveGroup', 1, 32767, -32768, 254, 981, 2, -12, 58, 0, 325, 3, 33, 42, 50, 0);
say('后');
insns.push({ t: 'ret' });
assert.deepEqual(compileBGI({ insns }, config).bytes, scene.bytes);
const report = { identicalIR: true, samples: 0, nativeRows: 0, jniRows: 0, rejected: 0, randomized: 0 };
const m = fromWasm(wasm, scene);
const lines = [],
  expected = [];
function record(command) {
  lines.push(command);
  expected.push([...m.words]);
}
function input(action, value = 0) {
  const token = m.frame.token;
  m.event(action, value);
  record(['event', action, value, token].join(' '));
}
input(A.START);
const before = m.save();
input(A.NEXT);
const first = m.frame;
assert.equal(first.fx, 'PARALLEL');
assert.equal(first.duration, 981);
assert.equal(first.tracks.length, 3);
assert.throws(() => m.save(), { code: 'UNSAFE' });
assert.deepEqual(first.layers[3], { asset: 'c', x: 33, y: 42, opacity: 50 });
let partial = first;
for (let elapsed = 0; elapsed < 981; elapsed++) {
  if (elapsed) input(A.TICK, 1);
  if (elapsed % 73 === 0) partial = m.frame;
  for (const base of [first, partial]) {
    const f = sampleFrame(base, elapsed - (base.duration - base.remain));
    assert.deepEqual(f.layers, m.frame.layers);
    assert.equal(f.mix, m.frame.mix);
    report.samples++;
  }
  if (elapsed >= 325) assert.deepEqual(m.frame.layers[2], { asset: 'b', x: -12, y: 58, opacity: 0 });
  if (elapsed === 325) assert.notEqual(m.frame.layers[1].x, 32767);
}
input(A.TICK, 1);
assert.equal(m.frame.text, '后');
assert.deepEqual(m.frame.layers, sampleFrame(first, Infinity).layers);
const final = m.save();
m.restore(before);
m.event(A.NEXT);
m.event(A.TICK, 31);
const stale = m.frame.token;
m.event(A.SKIP);
assert.throws(() => m.event(A.NEXT, 0, stale), { code: 'STALE' });
assert.deepEqual(m.save(), final);
const cold = fromWasm(wasm, scene);
cold.restore(final);
assert.deepEqual(cold.frame.layers, m.frame.layers);
assert.deepEqual(
  cold.history().map(x => x.text),
  ['前', '后']
);
const next = fromWasm(wasm, compile(init + a + b + '[wm]' + b + c + '[wm]终[p]'));
next.event(A.START);
next.event(A.TICK, S.MAX_MS);
assert.equal(next.frame.duration, 325);
assert.equal(next.frame.layers[1].x, 32767);
next.event(A.SKIP);
assert.equal(next.frame.text, '终');
const zero = fromWasm(wasm, compile(init + a.replace('981', '0') + c + '[wm]立刻[p]'));
assert.equal(zero.event(A.START).text, '立刻');
assert.equal(zero.frame.layers[1].opacity, 254);
const call = fromWasm(wasm, compile(init + '[call target=*one]终[p][s]\n*one\n' + a + b + '[wm][return]'));
assert.equal(call.event(A.START).depth, 1);
assert.equal(call.event(A.SKIP).text, '终');
// Exercise an aborted host request following a timer, including rollback to a
// partially advanced group with a fresh token, then retry without double-play.
const host = fromWasm(
  wasm,
  compileKAG(init + a + b + '[wm][bridge fn=go dest=f.v0]终[p]', { ...config, hosts: ['go'] })
);
host.event(A.START);
const prior = host.event(A.TICK, 127);
assert.equal(host.event(A.SKIP).phase, 'host');
assert.deepEqual(host.event(A.CANCEL_HOST).layers, prior.layers);
assert.equal(host.frame.remain, prior.remain);
assert.equal(host.event(A.SKIP).phase, 'host');
assert.equal(host.event(A.REPLY, 88).variables[0], 88);
const invalid = [
  a + a + '[wm]',
  a + b,
  a + '字[p]' + b + '[wm]',
  a + '[wait time=1][wm]',
  a + b.replace('325', '3600001') + '[wm]'
];
for (const s of invalid) {
  assert.throws(() => compile(s));
  report.rejected++;
}
const corrupt = (prog, patches) => {
  const bytes = prog.bytes.slice(),
    w = new DataView(bytes.buffer);
  for (const [pc, col, value] of patches) w.setUint32(4 * (S.HEADER + pc * S.WORDS + col), value, true);
  w.setUint32(20, crc(bytes), true);
  assert.throws(
    () => fromWasm(wasm, { bytes }),
    e => ['INSTRUCTION', 'TARGET', 'OPERAND'].includes(e.code)
  );
  report.rejected++;
};
for (const patch of [
  [[4, 1, 0]],
  [[4, 1, 1]],
  [[4, 1, 9]],
  [[4, 1, 4]],
  [[4, 1, 2]],
  [[4, 2, 1]],
  [[5, 0, Op.MOVE]],
  [[6, 1, 1]],
  [[6, 1, 8]],
  [[6, 2, 32768]],
  [[6, 4, 256]],
  [[6, 5, S.MAX_MS + 1]],
  [[0, 0, Op.TRACK]],
  [
    [3, 0, Op.JUMP],
    [3, 1, 5],
    [3, 2, 0]
  ],
  [
    [3, 0, Op.CALL],
    [3, 1, 7],
    [3, 2, 0]
  ]
])
  corrupt(scene, patch);
const branch = compile('选[link target=*go]走[endlink][s]\n*go\n' + a + b + '[wm]终[p]');
corrupt(branch, [[1, 2, 3]]);
// Property check the group against independent single-track VM runs.
let seed = 229;
const random = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
for (let round = 0; round < 64; round++) {
  const n = round === 0 ? 8 : 2 + random(7);
  let setup = '';
  const moves = [];
  for (let k = 0; k < n; k++) {
    const layer = k === 0 ? 'base' : k - 1;
    const xy = () => random(65536) - 32768;
    setup +=
      '[image layer=' +
      layer +
      ' storage=g' +
      k +
      ' left=' +
      xy() +
      ' top=' +
      xy() +
      ' opacity=' +
      random(256) +
      ']';
    const time = k === 0 ? S.MAX_MS : random(S.MAX_MS);
    moves.push(
      '[move layer=' + layer + ' time=' + time + ' path="(' + xy() + ',' + xy() + ',' + random(256) + ')"]'
    );
  }
  const play = tags => fromWasm(wasm, compile(setup + tags + '[wm]终[p]'));
  const group = play(moves.join(''));
  const base = group.event(A.START);
  const elapsed = 1 + random(S.MAX_MS - 1);
  const combined = group.event(A.TICK, elapsed);
  const projected = sampleFrame(base, elapsed);
  assert.deepEqual(projected.layers, combined.layers);
  for (const [k, tag] of moves.entries()) {
    const one = play(tag);
    one.event(A.START);
    if (one.frame.phase === 'timer') one.event(A.TICK, elapsed);
    assert.deepEqual(combined.layers[k], one.frame.layers[k]);
    report.randomized++;
  }
}
// Paused time, stale RAFs and a long frame must not advance more than once.
let callback,
  now = 0;
const clock = {
  performance: { now: () => now },
  requestAnimationFrame(fn) {
    callback = fn;
    return 1;
  },
  cancelAnimationFrame() {},
  clearTimeout() {}
};
const line = new Timeline(clock),
  events = [],
  frames = [];
const schedule = () =>
  line.schedule(
    first,
    false,
    f => frames.push(f),
    (...args) => events.push(args)
  );
schedule();
now = 200;
callback();
const old = callback;
line.stop();
now += 9000;
old();
schedule();
now += 126;
callback();
assert.deepEqual(frames.at(-1).layers, sampleFrame(first, 326).layers);
now += 1000;
callback();
callback();
old();
assert.deepEqual(events, [['tick', 981]]);
if (process.argv.includes('--native')) {
  const file = 'out/motion.vnb';
  fs.writeFileSync(file, scene.bytes);
  const compare = (exe, args) => {
    const result = execFileSync(exe, args, {
      input: lines.join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    });
    const rows = result
      .trim()
      .split('\n')
      .map(row => JSON.parse(row));
    assert.equal(rows.length, expected.length);
    for (const [i, r] of rows.entries()) {
      assert.equal(r.status, 0);
      assert.deepEqual(
        r.words.map(v => v >>> 0),
        expected[i]
      );
    }
    return rows.length;
  };
  report.nativeRows = compare('out/win/vnrun.exe', [file, '--wire']);
  report.jniRows = compare(fs.readFileSync('out/jni/java.txt', 'utf8').trim(), [
    '-Xcheck:jni',
    '-XX:-UsePerfData',
    '-Djava.library.path=out/jni',
    '-cp',
    'out/jni',
    'BridgeProbe',
    file
  ]);
}
fs.writeFileSync('out/motion.json', JSON.stringify(report, null, 2) + '\n');
console.log(report);
