import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileKAG } from '../lib/kag.mjs';
import { compileChapters } from '../lib/chapters.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { Action } from '../lib/spec.mjs';
const config = { namespace: 'macros' };
const compile = s => compileKAG(s, config);
const def =
  [
    '@macro name=drift',
    '@move layer=%layer time=%ms|550 path=%end',
    '@endmacro',
    '@macro name=launch',
    '@drift layer=0 end=%a',
    '@drift layer=1 ms=850 end=%b',
    '@wm',
    '@endmacro'
  ].join('\n') + '\n';
const source = def + '[launch a=(-20,54,120) b=(50,90,255)]结束[p]';
const expanded = '[move layer=0 time=550 path=(-20,54,120)][move layer=1 time=850 path=(50,90,255)][wm]结束[p]';
const result = compile(source);
assert.deepEqual(result.bytes, compile(expanded).bytes);
assert.match(result.sources[1], /scene.ks:9.*scene.ks:5.*scene.ks:2/);
const wasm = fs.readFileSync('out/vn.wasm');
const vm = fromWasm(wasm, result);
assert.equal(vm.event(Action.START).duration, 850);
assert.equal(vm.event(Action.SKIP).layers[1].x, -20);
const quote = compile('[macro name=hello][name text=%name]你好[p][endmacro][hello name="小林][s]"]');
assert.equal(fromWasm(wasm, quote).event(Action.START).name, '小林][s]');
assert.deepEqual(
  compile('[macro name=hi][name text=%%]你好[p][endmacro][hi]').bytes,
  compile('[name text=%]你好[p]').bytes
);
const bad = [
  def + '[launch a=(1,2,3)]',
  def + '[drift end=(0,0,0) layer=1 nope=yes][wm]',
  def + def + '[s]',
  '[macro name=move][s][endmacro][s]',
  '[endmacro]',
  '[macro name=x][endmacro]',
  '[macro name=x][x][endmacro][x]',
  '[macro name=x][y][endmacro][macro name=y][x][endmacro][x]',
  '[macro name=x][p]',
  '[macro name=x][macro name=y][s][endmacro][endmacro][s]',
  '[macro name=x]\n*inner\n[s][endmacro][s]',
  '甲[p][macro name=x][s][endmacro][s]',
  '[macro name=x][name text=%a.b][endmacro][x]',
  def + '[launch a=(1,2,3) b=(9,9,999)]'
];
for (const src of bad)
  assert.throws(
    () => compile(src),
    e => !!e.source
  );
const exponential = ['[macro name=m0][cm][endmacro]'];
for (let i = 1; i <= 11; i++)
  exponential.push('[macro name=m' + i + ']' + ('[m' + (i - 1) + ']').repeat(3) + '[endmacro]');
assert.throws(() => compile(exponential.join('') + '[m11][s]'), /展开.*超限/);
assert.throws(
  () =>
    compileChapters(
      {
        entry: 'a',
        chapters: [
          { id: 'a', language: 'kag', source: def + '[s]' },
          { id: 'b', language: 'kag', source: '[launch][s]' }
        ]
      },
      config
    ),
  /未支持 KAG/
);
const report = { identicalIR: true, nested: true, rejected: bad.length + 2, source: result.sources[1] };
fs.writeFileSync('out/macros.json', JSON.stringify(report, null, 2) + '\n');
console.log(report);
