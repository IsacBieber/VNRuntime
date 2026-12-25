import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pack } from '../tools/pack.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { compileChapters } from '../lib/chapters.mjs';
import { lowerLines } from '../examples/line-adapter.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { Action } from '../lib/spec.mjs';
import { createHash } from 'node:crypto';

const dir = fs.mkdtempSync('out/pack-');
const config = path.join(dir, 'big.json');
const sample = JSON.parse(fs.readFileSync('examples/postcard.project.json', 'utf8'));
const count = 36;
const json = {
  ...sample,
  programs: [{ id: 'kag', label: 'KAG', source: 'test.ks' }],
  assets: {
    evening: '../media/dusk.png',
    ...Object.fromEntries(Array.from({ length: count }, (_, i) => ['poster' + i, '../media/dusk.png']))
  }
};
const file = path.join(dir, 'test.ks');
const label = '</script><script>notACommand()</script>';
try {
  fs.writeFileSync(config, JSON.stringify(json));
  fs.writeFileSync(file, '[image layer=base storage=evening]信件[p]');
  assert.throws(() => pack(config, dir), /--split/);
  json.title = label;
  fs.writeFileSync(config, JSON.stringify(json));
  pack(config, dir, { split: true });
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'media.json')));
  assert.equal(list.length, 1);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert(!html.includes(label));
  assert.equal((html.match(/<\/script>/gi) || []).length, 1);
  const member = path.join(dir, list[0].path);
  const size = list[0].size;
  assert(size * (count + 1) > 32 * 1024 * 1024);
  assert.equal(createHash('sha256').update(fs.readFileSync(member)).digest('hex'), list[0].sha);
  assert(html.length < 250000);
  const wasm = fs.readFileSync('out/vn.wasm');
  const machine = fromWasm(
    wasm,
    compileChapters(
      {
        entry: 'app',
        chapters: [
          { id: 'app', language: 'kag', source: '[call storage=n]结束[p]' },
          { id: 'n', language: 'tsv', source: '回信\t风向变了。' }
        ]
      },
      { namespace: 'tsv' },
      new Map([['tsv', lowerLines]])
    )
  );
  assert.equal(machine.event(Action.START).name, '回信');
  assert.equal(machine.event(Action.NEXT).text, '结束');
  const broken = compileKAG('一[p]二[p]', { namespace: 'bad' });
  broken.bytes[0] = 0;
  assert.throws(() => fromWasm(wasm, broken));
  fs.writeFileSync(
    'out/resources.json',
    JSON.stringify(
      {
        logicalMediaReferences: count + 1,
        unique: 1,
        logicalBytes: size * (count + 1),
        mediaBytes: size,
        htmlBytes: Buffer.byteLength(html),
        extension: true,
        escaped: true
      },
      null,
      2
    ) + '\n'
  );
  console.log('PASS split references, media deduplication, injection-safe title and third-party frontend');
} finally {
  if (path.dirname(path.resolve(dir)) === path.resolve('out') && path.basename(dir).startsWith('pack-'))
    fs.rmSync(dir, { recursive: true, force: true });
}
