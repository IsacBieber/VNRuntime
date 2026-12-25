import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Op, Action as A, Fault, Size as S, Alu } from '../lib/spec.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { compileBGI } from '../lib/bgi.mjs';
import { Builder, crc } from '../lib/ir.mjs';
import { fromWasm, base64, unbase64 } from '../lib/machine.mjs';
import { checkedRules, withRules } from '../lib/rules.mjs';
import { manifest, player } from '../lib/session.mjs';

const mod = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const k = (s, extra = {}) => compileKAG(s, { namespace: 'unit', ...extra });
const create = program => fromWasm(mod, program);
const boot = (s, extra) => {
  const vm = create(k(s, extra));
  vm.event(A.START, 123);
  return vm;
};
const error = (fn, code) => assert.throws(fn, e => e.code === code, code);
const reject = (promise, code) => assert.rejects(promise, e => e.code === code, code);
const corrupt = (arr, word, value, repair = true) => {
  const bytes = Uint8Array.from(arr),
    v = new DataView(bytes.buffer);
  v.setUint32(word * 4, value, true);
  if (repair) v.setUint32(20, crc(bytes), true);
  return bytes;
};
const tests = [];
async function test(label, fn) {
  try {
    await fn();
    tests.push(label);
  } catch (e) {
    console.error('FAILED', label);
    throw e;
  }
}
await test('invalid script syntax and unsupported runtime capabilities', () => {
  for (const s of [
    '[jump target=*lost]',
    '[trans time=200]',
    '[iscript]a=1[endscript]',
    '[wait time=-1]',
    '[eval exp="f.v1=globalThis.foo()"]',
    '[eval exp="f.v1=2@"]',
    '[eval exp="f.v0=1+2;alert(0)"]',
    '[eval exp="f.v1=3.14"]',
    '[eval exp="f.v64=4"]',
    '[eval exp="f.v1=rand(0)"]',
    '[eval exp="f.v0 = ' + '('.repeat(75) + '1' + ')'.repeat(75) + '"]',
    '[bridge fn=anything dest=f.v0]',
    '[call storage=evil.ks target=*s]',
    '*s\n*s\n[s]',
    '[link target=*s]坏[s]',
    '[endlink]',
    '[p]',
    '[unknown]',
    '[image storage=../../file layer=base]',
    '[name text="甲" text="乙"]',
    '[l',
    '[if exp=true]',
    '[else]',
    '[endif]',
    '[backlay][image page=back storage=abc layer=base]',
    '[move layer=0 time=50 path="(0,2,3)"]',
    '[wait time=1.2]',
    '[image layer=base storage=unknown]',
    '[image layer=0 storage=foo page=back]',
    '[playse storage=abc volume=200]',
    '[playbgm storage=abc loop=false]',
    '本文',
    '\ud800[p]'
  ]) {
    assert.throws(
      () => k(s, { assets: {} }),
      e => e.message.includes('scene.ks'),
      s
    );
  }
  assert.throws(() => k('[eval exp="f.v0 == 3"]'));
});
await test('BGI rejects side channels, fused flags, unsound stack joins and unknown operations', () => {
  const d = v => ({ t: 'd', v }),
    s = v => ({ t: 's', v }),
    ret = { t: 'ret' };
  const cases = [
    [{ t: 'p', n: 0 }],
    [{ t: 'skip' }],
    [{ t: 'd', v: 1, printNameMode: true }, ret],
    [d(0), { t: 'ar', op: 'mul' }, ret],
    [s('unknown'), { t: 'c' }, ret],
    [{ t: 'o', v: 'no' }, { t: 'jmp' }, ret],
    [d(0), s('_DrawBG'), { t: 'c' }, ret],
    [s('A'), s('B'), { t: 'p', namePolicy: {} }, ret],
    [{ t: 'bo', v: 8 }, s('x'), { t: 'mv' }, ret],
    [d(99), { t: 'rv' }, ret],
    [d(1), { t: 'lbl', v: 'joined' }, ret],
    [d(1), s('_SelectEx'), { t: 'c' }, ret],
    [s('a'), s('b'), { t: 'ar', op: 'bad' }, ret]
  ];
  for (const insns of cases) assert.throws(() => compileBGI({ id: 'test', insns }), /scene.json#/);
  assert.throws(() => compileBGI({ id: 'test', insns: [ret], labels: { x: 1 } }));
});
await test('integer precedence, short-circuit, negation, nested branches, conditional call', () => {
  const s = boot(String.raw`@eval exp="f.v1=2+5*3"
@if exp="f.v1 != 17"
错误[p]
@elsif exp="(false && (1/0)) || (!(f.v1 < 12) && true)"
@call target=*sub cond="f.v1 == 17"
@else
空[p]
@endif
@eval exp="f.v3=true || rand(100)"
@eval exp="f.v4=-2147483648"
正确[[q][r]测试[p][s]
*sub
[eval exp="f.v1 += 10"][eval exp="f.v2=-(7%3)"][return]`);
  assert.equal(s.frame.text, '正确[q]\n测试');
  assert.equal(s.frame.seed, 123);
  assert.deepEqual(s.frame.variables.slice(1, 5), [27, -1, 1, -2147483648]);
});
await test('constants and loops have deterministic boundaries', () => {
  const s = boot('@eval exp="f.v2=0"\n*go\n[eval exp="f.v2 += 1"][jump cond="f.v2<39" target=*go]停[p]');
  assert.equal(s.frame.variables[2], 39);
  assert.equal(s.event(A.NEXT).phase, 'end');
  error(() => s.event(A.NEXT), 'ORDER');
});
await test('stale input and invalid choice leave checkpoint untouched', () => {
  const s = boot('开始[p]选[link target=*ok]一[endlink][s]\n*ok\n确认[p]');
  const first = s.frame.token;
  s.event(A.NEXT);
  const snap = s.save();
  for (const value of [-1, 1, 2147483647]) error(() => s.event(A.PICK, value), 'OPTION');
  error(() => s.event(A.PICK, 0, first), 'STALE');
  error(() => s.event(A.NEXT), 'ORDER');
  error(() => s.event(A.PICK, NaN), 'OPERAND');
  assert.deepEqual(s.save(), snap);
  s.event(A.PICK, 0);
  const late = s.frame.token;
  s.restore(snap);
  error(() => s.event(A.PICK, 0, late), 'STALE');
  assert.equal(s.event(A.PICK, 0).text, '确认');
});
await test('budget, recursive calls, division and integer faults roll back writes and effects', () => {
  for (const [tail, code] of [
    ['*again\n[eval exp="f.v5+=1"][jump target=*again]', 'BUDGET'],
    ['*rec\n[call target=*rec]', 'CALL_DEPTH'],
    ['[return]', 'RETURN'],
    ['[eval exp="f.v1=1/0"]', 'ARITHMETIC'],
    ['[eval exp="f.v1=5/2"]', 'ARITHMETIC'],
    ['[eval exp="f.v2=-2147483648 / -1"]', 'ARITHMETIC'],
    ['[eval exp="f.v1=2147483647+1"]', 'ARITHMETIC'],
    ['[playse storage=tone]'.repeat(S.EFFECTS + 1), 'LIMIT']
  ]) {
    const s = boot(
      '保存[p]\n[playbgm storage=lost][image layer=0 storage=lostPicture][eval exp="f.v0=rand(200)"]\n' + tail
    );
    const snap = s.save(),
      words = s.words.slice();
    error(() => s.event(A.NEXT), code);
    assert.deepEqual(s.save(), snap);
    assert.deepEqual(s.backend.read(false), words);
  }
});
await test('history bounded, chronological, deterministic after wraparound', () => {
  const s = boot(Array.from({ length: 600 }, (_, i) => i + '[p]').join(''));
  for (let i = 1; i < 600; i++) s.event(A.NEXT);
  assert.equal(s.history().length, S.HISTORY);
  assert.equal(s.history()[0].text, '' + (600 - S.HISTORY));
  const snapshot = s.save();
  s.restore(snapshot);
  assert.deepEqual(s.save(), snapshot);
  assert.equal(s.history().at(-1).text, '599');
});
await test('movement endpoints, wait generations, voice metadata, one-shot suppression', () => {
  const s = boot(
    '[image layer=0 storage=bird left=-100 opacity=0][playse storage=beep][move layer=0 time=500 path="(100,-40,254)"][wm][voice storage=v volume=50]一[p]二[p]'
  );
  assert.equal(s.frame.effects.length, 1);
  const old = s.frame.token;
  error(() => s.save(), 'UNSAFE');
  error(() => s.event(A.TICK, 0), 'OPERAND');
  s.event(A.TICK, 250);
  assert(Math.abs(s.frame.layers[1].x) <= 1);
  assert.equal(s.frame.effects.length, 0);
  error(() => s.event(A.TICK, 50, old), 'STALE');
  const f = s.event(A.TICK, 250);
  assert.equal(f.layers[1].opacity, 254);
  assert.equal(f.layers[1].y, -40);
  assert.deepEqual(f.voice, { asset: 'v', volume: 50 });
  const snap = s.save();
  s.event(A.NEXT);
  assert.equal(s.frame.voice.asset, '');
  s.restore(snap);
  assert.equal(s.frame.effects.length, 0);
  assert.equal(s.history()[0].voice, 'v');
});
await test('declared host wait and retained call depth, only explicit reply resumes', () => {
  const s = boot('[call target=*read]完成[p][s]\n*read\n[bridge fn=probe arg="7*3" dest=f.v7]已知[p][return]', {
    hosts: ['probe']
  });
  assert.equal(s.frame.host, 'probe');
  assert.equal(s.frame.arg, 21);
  assert.equal(s.frame.depth, 1);
  error(() => s.event(A.NEXT), 'ORDER');
  error(() => s.save(), 'UNSAFE');
  const token = s.frame.token;
  s.event(A.REPLY, 45);
  const snap = s.save();
  error(() => s.event(A.REPLY, 1, token), 'STALE');
  s.event(A.NEXT);
  s.restore(snap);
  assert.equal(s.event(A.NEXT).depth, 0);
  assert.equal(s.frame.variables[7], 45);
});

await test('binary validation including links, padding, strings, opcode bounds and reserved fields', () => {
  const p = k('说[p][s]'),
    mut = (i, v, repair = true) => create({ bytes: corrupt(p.bytes, i, v, repair) });
  for (const [i, v, code] of [
    [0, 0, 'FORMAT'],
    [1, 2, 'VERSION'],
    [2, 4, 'FORMAT'],
    [3, 0, 'LIMIT'],
    [4, 0, 'LIMIT'],
    [6, 1, 'FORMAT'],
    [8, 201, 'INSTRUCTION'],
    [9, 99, 'OPERAND'],
    [10, 999, 'OPERAND'],
    [11, 1, 'OPERAND'],
    [14, Op.JZ, 'TARGET'],
    [20, 2, 'FORMAT']
  ])
    error(() => mut(i, v), code);
  error(() => mut(9, 1, false), 'INTEGRITY');
  const q = k('[link target=*yes]甲[endlink][s]\n*yes\n是[p]');
  error(() => create({ bytes: corrupt(q.bytes, S.HEADER + S.WORDS + 2, 1) }), 'TARGET');
  error(() => create({ bytes: corrupt(q.bytes, S.HEADER + S.WORDS, Op.END) }), 'INSTRUCTION');
  const bad = Uint8Array.from(p.bytes);
  bad[bad.length - 1] = 0xff;
  error(() => create({ bytes: corrupt(bad, 6, 0) }), 'STRING');
  for (const size of [0, 1, 7, 23, 31, p.bytes.length - 1])
    error(() => create({ bytes: p.bytes.slice(0, size) }), 'FORMAT');
});
await test('truncated, damaged, wrong-scope and inconsistent snapshots are transactional', () => {
  const s = boot('记录[p]下一句[p]'),
    original = s.save();
  const t = boot('记录[p]别的剧情[p]');
  error(() => s.restore(t.save()), 'SAVE_SCOPE');
  error(() => s.restore(original.slice(1)), 'SAVE_FORMAT');
  const other = S.VARS + S.DEPTH + 10;
  const fields = [
    [6, 4],
    [7, 333],
    [8, 0],
    [9, S.DEPTH + 1],
    [10 + S.VARS, 3],
    [other, 5000],
    [other + 1, 32900],
    [other + 3, 300],
    [other + S.LAYERS * 4 + 1, 101],
    [other + S.LAYERS * 4 + 6, 0],
    [other + S.LAYERS * 4 + 7, 1]
  ];
  for (const [i, v] of fields) error(() => s.restore(corrupt(original, i, v)), 'SAVE_STATE');
  for (let i = 0; i < original.length; i += 7) {
    const copy = original.slice();
    copy[i] ^= 1;
    assert.throws(() => s.restore(copy));
    assert.deepEqual(s.save(), original);
  }
});
function memory() {
  const data = new Map();
  return {
    data,
    getItem: k => data.get(k) ?? null,
    setItem(k, value) {
      if (this.fail?.(k)) throw Error('out of space');
      data.set(k, value);
    }
  };
}
const plan = manifest('sample', 'demo', 'kag', 'unit1');
const game = k('第一句[p]第二句[p][wait time=200]第三句[p][s]');
async function open(storage, info = plan) {
  const p = player(create(game), info, storage);
  await p.dispatch('open');
  return p;
}
await test('restore fallback keeps last good record after damage', async () => {
  const store = memory(),
    s = await open(store);
  await s.dispatch('newGame');
  await s.dispatch('save', 'quick');
  await s.dispatch('advance');
  await s.dispatch('save', 'quick');
  store.data.set(s.scope + ':quick', '{bad');
  const result = await s.dispatch('load', 'quick');
  assert.equal(result.recovered, true);
  assert.equal(s.frame.text, '第一句');
  assert.equal(s.info('quick').backup, true);
  await s.dispatch('save', 'quick');
  assert.equal(s.info('quick').backup, false);
  const foreign = await open(store, { ...plan, story: 'other' });
  assert.equal(foreign.info('quick'), null);
  await reject(foreign.dispatch('load', 'quick'), 'NO_SAVE');
  assert.equal(foreign.frame.phase, 'title');
});
await test('storage failure cannot overwrite active save and pausing still suspends input', async () => {
  const store = memory(),
    s = await open(store);
  await s.dispatch('newGame');
  await s.dispatch('save', '1');
  const old = store.getItem(s.scope + ':1');
  await s.dispatch('advance');
  store.fail = k => !k.endsWith(':prev');
  await reject(s.dispatch('save', '1'), 'WRITE_FAILED');
  assert.equal(old, store.getItem(s.scope + ':1'));
  await reject(s.dispatch('pause'), 'WRITE_FAILED');
  assert.equal(s.active, false);
  await reject(s.dispatch('advance'), 'BAD_STATE');
  await s.dispatch('resume');
  await s.dispatch('load', '1');
  assert.equal(s.frame.text, '第一句');
});
await test('rapid double taps, unsafe timers and pause preserve the last stable line', async () => {
  const store = memory(),
    s = await open(store);
  await s.dispatch('newGame');
  const token = s.frame.token,
    one = s.dispatch('advance');
  await reject(s.dispatch('advance'), 'BUSY');
  await one;
  await reject(s.dispatch('advance', 0, token), 'STALE');
  await s.dispatch('checkpoint');
  await s.dispatch('advance');
  assert.equal(s.frame.phase, 'timer');
  await reject(s.dispatch('save', '1'), 'UNSAFE');
  await s.dispatch('pause');
  await reject(s.dispatch('tick', 15), 'INACTIVE');
  const back = await open(store);
  await back.dispatch('continue');
  assert.equal(back.frame.text, '第二句');
  await s.dispatch('resume');
  await s.dispatch('tick', 200);
  assert.equal(s.frame.text, '第三句');
});
await test('scope, caption and corrupted data cannot be used as host code', async () => {
  const store = memory(),
    s = await open(store);
  await s.dispatch('newGame');
  await reject(s.dispatch('save', 'constructor'), 'BAD_SLOT');
  await s.dispatch('save', '2');
  const key = s.scope + ':2',
    r = JSON.parse(store.getItem(key));
  const data = unbase64(r.value.raw);
  r.value.raw = base64(corrupt(data, 7, 123));
  store.setItem(key, JSON.stringify(r));
  await reject(s.dispatch('load', '2'), 'SAVE_STATE');
  assert.equal(s.frame.text, '第一句');
  r.scope = 'other';
  store.setItem(key, JSON.stringify(r));
  await reject(s.dispatch('load', '2'), 'BAD_SNAPSHOT');
  assert.equal(s.frame.text, '第一句');
});
await test('rule errors roll back all previous replies, effects and history', () => {
  const rules = [{ id: 'score', from: 1, values: [2, 1] }];
  const host = '[bridge fn=score arg=1 dest=f.v3]';
  const story = k('之前[p][playse storage=click]' + host + '[bridge fn=score arg=f.v3 dest=f.v4]之后[p]', {
    hosts: ['score']
  });
  const calls = [];
  let fail = true;
  const m = withRules(create(story), rules, (idx, arg) => {
    calls.push([idx, arg]);
    return fail && arg === 2 ? -1 : 3 - arg;
  });
  m.event(A.START);
  const before = m.save(),
    token = m.frame.token;
  error(() => m.event(A.NEXT), 'HOST_RESULT');
  assert.deepEqual(m.save(), before);
  assert.deepEqual(
    m.history().map(e => e.text),
    ['之前']
  );
  assert.equal(m.frame.effects.length, 0);
  assert.notEqual(m.frame.token, token);
  error(() => m.event(A.NEXT, 0, token), 'STALE');
  fail = false;
  m.event(A.NEXT);
  assert.equal(m.frame.text, '之后');
  assert.deepEqual(m.frame.variables.slice(3, 5), [2, 1]);
  assert.equal(m.frame.effects.length, 1);
  assert.deepEqual(calls, [
    [0, 1],
    [0, 2],
    [0, 1],
    [0, 2]
  ]);
  for (const [script, code] of [
    [host.repeat(33), 'HOST_LIMIT'],
    [host.replace('arg=1', 'arg=3'), 'HOST_RANGE'],
    [host + '[eval exp="f.v2 = 1 / 0"]', 'ARITHMETIC']
  ]) {
    const u = withRules(create(k('上句[p]' + script + '下句[p]', { hosts: ['score'] })), rules);
    u.event(A.START);
    const saved = u.save();
    error(() => u.event(A.NEXT), code);
    assert.deepEqual(u.save(), saved);
  }
  for (const bad of [
    [...rules, ...rules],
    [{ ...rules[0], values: [] }],
    [{ ...rules[0], from: 2147483647 }],
    [{ ...rules[0], id: 'x()' }]
  ]) {
    assert.throws(() => checkedRules(bad));
  }
});
await test('checksum-valid invalid position cannot replace a good backup', async () => {
  const store = memory(),
    s = await open(store);
  await s.dispatch('newGame');
  const key = s.scope + ':1';
  await s.dispatch('save', '1');
  const first = store.getItem(key);
  await s.dispatch('advance');
  await s.dispatch('save', '1');
  const corruptRecord = JSON.parse(store.getItem(key)),
    token = s.frame.token;
  corruptRecord.value.raw = base64(corrupt(unbase64(corruptRecord.value.raw), 7, 9999));
  store.setItem(key, JSON.stringify(corruptRecord));
  assert.equal(s.info('1').backup, true);
  assert.equal(s.frame.token, token);
  assert.equal((await s.dispatch('load', '1')).recovered, true);
  assert.equal(s.frame.text, '第一句');
  await s.dispatch('advance');
  await s.dispatch('save', '1');
  assert.equal(store.getItem(key + ':prev'), first);
  assert.equal(s.info('1').backup, false);
});
await test('backlay freezes the precise intermediate foreground, even before the first user wait', () => {
  const f = boot(
    '[image layer=base storage=blue][backlay][image layer=base page=back storage=red][trans time=100][wt]终[p]'
  ).frame;
  assert.equal(f.before[0].asset, 'blue');
  assert.equal(f.layers[0].asset, 'red');
  const m = boot(
    '[image layer=base storage=old]甲[p][image layer=base storage=green][backlay][image layer=base page=back storage=white][trans time=300][wt]乙[p]'
  );
  m.event(A.NEXT);
  assert.equal(m.frame.before[0].asset, 'green');
  m.event(A.TICK, 150);
  assert.equal(m.frame.before[0].asset, 'green');
  assert.equal(m.frame.layers[0].asset, 'white');
  assert.equal(m.event(A.SKIP).layers[0].asset, 'white');
});
fs.writeFileSync('out/edge.json', JSON.stringify({ tests, count: tests.length }, null, 2) + '\n');
console.log('PASS', tests.length, 'compiler, safety and session groups');
