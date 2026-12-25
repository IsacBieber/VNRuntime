import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromWasm, base64, unbase64 } from '../lib/machine.mjs';
import { manifest, player } from '../lib/session.mjs';
import { withRules } from '../lib/rules.mjs';
import { Size } from '../lib/spec.mjs';
import { crc } from '../lib/ir.mjs';
import { checkedRules } from '../lib/rules.mjs';
import { createHash } from 'node:crypto';
const wasm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const rules = checkedRules(JSON.parse(fs.readFileSync('examples/rules.json')));
const report = [];
const create = async (kind = 'kag') => {
  const index = kind === 'kag' ? 0 : 1,
    filename = 'out/app/story' + index + '.vnb';
  const bytes = fs.readFileSync(filename),
    meta = JSON.parse(fs.readFileSync(filename + '.map.json'));
  const hash = createHash('sha256').update(meta.sha256).update(JSON.stringify(rules)).digest('hex');
  const state = new Map(),
    store = {
      getItem: key => state.get(key) ?? null,
      setItem(key, value) {
        if (this.full) throw Error('full');
        state.set(key, value);
      }
    };
  const machine = withRules(fromWasm(wasm, { bytes }), rules);
  const p = player(machine, manifest('radio', 'r1', kind, hash), store);
  await p.dispatch('open');
  return { state, p, store };
};
const pc = await create(),
  phone = await create(),
  wrong = await create('bgi');
await pc.p.dispatch('newGame');
await phone.p.dispatch('newGame');
await phone.p.dispatch('save', '1');
await phone.p.dispatch('save', 'quick');
await phone.p.dispatch('checkpoint');
const original = new Map(phone.state);
await pc.p.dispatch('advance');
const exported = pc.p.exportCurrent();
fs.mkdirSync('out/host', { recursive: true });
fs.writeFileSync('out/host/portable.vnsave', exported);
const record = JSON.parse(exported);
const preview = phone.p.preview(exported);
assert.equal(preview.caption, pc.p.frame.text);
assert.deepEqual(phone.state, original);
assert.equal(phone.p.frame.history, 1);
assert.throws(
  () => wrong.p.preview(exported),
  e => e.code === 'INCOMPATIBLE_SAVE'
);
await assert.rejects(wrong.p.dispatch('import', exported));
assert.equal(wrong.state.size, 0);
report.push('preview is read-only and a sibling adapter is refused');
for (const invalid of [
  '',
  exported.slice(0, -1),
  '[]',
  'x'.repeat(16385),
  JSON.stringify({ ...record, scope: 'other' })
]) {
  await assert.rejects(phone.p.dispatch('import', invalid));
  assert.deepEqual(phone.state, original);
}
for (const [offset, v] of [
  [7, 9999],
  [10 + Size.VARS + Size.DEPTH, 3],
  [10 + Size.VARS + Size.DEPTH + 4 * Size.LAYERS, 2]
]) {
  const b = unbase64(record.value.raw),
    view = new DataView(b.buffer);
  view.setUint32(offset * 4, v, true);
  view.setUint32(20, crc(b), true);
  const invalid = JSON.stringify({ ...record, value: { ...record.value, raw: base64(b) } });
  await assert.rejects(phone.p.dispatch('import', invalid));
  assert.deepEqual(phone.state, original);
}
phone.store.full = true;
await assert.rejects(phone.p.dispatch('import', exported), e => e.code === 'WRITE_FAILED');
assert.deepEqual(phone.state, original);
assert.equal(phone.p.frame.history, 1);
phone.store.full = false;
report.push(
  'wrong scope, malformed data, invalid media references and storage failure leave local saves unchanged'
);
record.value.caption = '<script>never used</script>';
record.slot = 'quick';
const spoofed = JSON.stringify(record);
await phone.p.dispatch('import', spoofed);
assert.equal(phone.p.info('incoming').caption, pc.p.frame.text);
assert.equal(phone.p.frame.history, 2);
for (const [k, v] of original) assert.equal(phone.state.get(k), v);
assert.equal(phone.state.size, original.size + 1);
await phone.p.dispatch('advance');
assert.throws(
  () => phone.p.exportCurrent(),
  e => e.code === 'UNSAFE'
);
await phone.p.dispatch('skip');
await pc.p.dispatch('import', phone.p.exportCurrent());
assert.equal(pc.p.frame.text, phone.p.frame.text);
assert.deepEqual(pc.p.history(), phone.p.history());
assert.equal(pc.p.frame.history, 3);
await phone.p.dispatch('import', pc.p.exportCurrent());
assert(phone.state.has(phone.p.scope + ':incoming:prev'));
report.push('two-way exchange, preview text derived from program, previous external slot retained');
for (let n = 0; n < 4097; n = n < 64 ? n + 1 : n + 61) {
  const x = Uint8Array.from({ length: n }, (_, i) => (i * 23 + n * 17) & 255);
  assert.equal(base64(x), Buffer.from(x).toString('base64'));
  assert.deepEqual(unbase64(base64(x)), x);
}
report.push('Base64 codec round trip and independent reference');
fs.writeFileSync('out/portable.json', JSON.stringify(report, null, 2) + '\n');
console.log('PASS', report.length, 'portable groups');
