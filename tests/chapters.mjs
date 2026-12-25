import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Action, View, Phase } from '../lib/spec.mjs';
import { compileChapters } from '../lib/chapters.mjs';
import { compileFile } from '../tools/compile.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { lowerLines } from '../examples/line-adapter.mjs';

const wasm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const project = JSON.parse(fs.readFileSync('examples/mail.story.json', 'utf8'));
const chapters = project.chapters.map(({ id, file, language }) => {
  const text = fs.readFileSync('examples/' + file, 'utf8');
  return { id, language, source: language === 'bgi' ? JSON.parse(text) : text };
});
const opts = { namespace: 'postcard', assets: { evening: 'image' } };
const link = (units, entry = project.entry, ext) => compileChapters({ chapters: units, entry }, opts, ext);
const compiled = link(chapters);
const plain = compileFile('examples/postcard.ks', 'postcard', opts.assets);
assert.deepEqual(compiled.bytes, link([...chapters].reverse()).bytes);
assert.deepEqual(compiled.bytes, compileFile('examples/mail.story.json', 'postcard', opts.assets).bytes);
const file = 'out/postcard/story0.vnb';
assert.deepEqual(Buffer.from(compiled.bytes), fs.readFileSync(file));
const java = fs.readFileSync('out/jni/java.txt', 'utf8').trim();
const evidence = { chapters: compiled.chapters, paths: [], restores: 0, extension: false };
for (const pick of [0, 1]) {
  const m = fromWasm(wasm, compiled),
    standalone = fromWasm(wasm, plain);
  const events = [
    [Action.START, 71],
    [Action.NEXT],
    [Action.NEXT],
    [Action.PICK, pick],
    [Action.NEXT],
    [Action.NEXT]
  ];
  const path = [];
  for (let i = 0; i < events.length; i++) {
    const f = m.event(...events[i]),
      g = standalone.event(...events[i]);
    for (const k of ['name', 'text', 'phase', 'choices', 'layers', 'music', 'effects', 'history', 'seed']) {
      assert.deepEqual(f[k], g[k], k);
    }
    path.push({ text: f.text, depth: f.depth, source: f.source });
    if (i > 1) continue;
    assert.equal(f.depth, i + 1);
    assert.equal(f.variables[4], 41 + i);
    assert(f.source.startsWith(i === 0 ? 'counter.json#' : 'stamp.ks:'));
    const bytes = m.save(),
      cold = fromWasm(wasm, compiled);
    cold.restore(bytes);
    for (const args of events.slice(i + 1, 3)) cold.event(...args);
    assert.equal(cold.frame.phase, 'choice');
    assert.equal(cold.frame.depth, 0);
    assert.equal(cold.frame.variables[4], 42);
    for (const [exe, args, encoding] of [
      ['out/win/vnrun.exe', [file, '--wire'], 'hex'],
      [
        java,
        [
          '-Xcheck:jni',
          '-XX:-UsePerfData',
          '-Djava.library.path=out/jni',
          '-cp',
          'out/jni',
          'BridgeProbe',
          file
        ],
        'base64'
      ]
    ]) {
      const inputs = ['load ' + Buffer.from(bytes).toString(encoding), 'event ' + Action.NEXT + ' 0 2'];
      if (!i) inputs.push('event ' + Action.NEXT + ' 0 3');
      const lines = execFileSync(exe, args, { encoding: 'utf8', input: inputs.join('\n') + '\n' })
        .trim()
        .split('\n')
        .map(JSON.parse);
      assert(lines.every(x => x.status === 0));
      assert.equal(lines[0].words[View.DEPTH], i + 1);
      assert.deepEqual(lines.at(-1).words, [...cold.words]);
      evidence.restores++;
    }
  }
  assert.equal(m.frame.phase, 'end');
  evidence.paths.push(path);
}
assert.throws(() => link(chapters.slice(0, 2)), /stamp.ks/);
assert.throws(() => link([...chapters, chapters[1]]), /重复章节/);
assert.throws(() => link(chapters, 'missing'), /入口/);
assert.throws(() => link([{ id: 'x', language: 'unknown', source: '' }], 'x'), /未注册/);
assert.throws(() => link(chapters, project.entry, new Map([['kag', lowerLines]])), /重复/);
const extension = new Map([['lines', lowerLines]]);
const plugin = [
  { id: 'main', language: 'kag', source: '[call storage=scene.tsv]已返回[p][s]' },
  { id: 'scene.tsv', language: 'lines', source: '解说\t外部格式\n\t下一行' }
];
const vm = fromWasm(wasm, link(plugin, 'main', extension));
assert.equal(vm.event(Action.START).name, '解说');
const saved = vm.save();
assert.equal(vm.event(Action.NEXT).text, '下一行');
assert.equal(vm.event(Action.NEXT).text, '已返回');
vm.restore(saved);
assert.equal(vm.frame.source, 'scene.tsv:1');
assert.equal(vm.frame.depth, 1);
assert.throws(
  () => link([plugin[0], { ...plugin[1], source: 'one column' }], 'main', extension),
  /scene.tsv:1/
);
evidence.extension = true;
const menu = link(
  [
    {
      id: 'a',
      language: 'kag',
      source: '[link storage=b target=*same]去乙[endlink][link target=*same]留甲[endlink][s]\n*same\n甲[p]'
    },
    { id: 'b', language: 'kag', source: '*same\n乙[p][jump storage=a target=*same]' }
  ],
  'a'
);
const v = fromWasm(wasm, menu);
v.event(Action.START);
assert.equal(v.event(Action.PICK, 0).text, '乙');
assert.equal(v.event(Action.NEXT).text, '甲');
fs.writeFileSync('out/chapters.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(
  'PASS mixed KAG/BGI/KAG, nested cold loads',
  evidence.restores,
  'TSV plugin, local and remote links'
);
