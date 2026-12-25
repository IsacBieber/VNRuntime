import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { compileChapters } from '../lib/chapters.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { compileBGI } from '../lib/bgi.mjs';
import { checkedRules } from '../lib/rules.mjs';
import { identifier } from '../lib/ir.mjs';
import { fromWasm } from '../lib/machine.mjs';

const sha = raw => createHash('sha256').update(raw).digest('hex');
export const root = fileURLToPath(new URL('../', import.meta.url));
export function compileFile(filename, namespace, assets, hosts) {
  const src = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '');
  const config = { file: path.basename(filename), namespace, assets, hosts };
  const ext = path.extname(filename).toLowerCase();
  if (filename.toLowerCase().endsWith('.story.json')) {
    const project = JSON.parse(src);
    if (!Array.isArray(project.chapters) || project.chapters.length > 4096) throw Error('Invalid chapter list');
    const chapters = project.chapters.map(({ id, file, language }) => {
      const body = fs.readFileSync(path.resolve(path.dirname(filename), file), 'utf8').replace(/^\uFEFF/, '');
      return { id, language, source: language === 'bgi' ? JSON.parse(body) : body };
    });
    return compileChapters({ entry: project.entry, chapters }, config);
  }
  if (ext === '.ks') return compileKAG(src, config);
  if (ext === '.json') return compileBGI(JSON.parse(src), config);
  throw Error('Use .ks or .json');
}
export function writeProgram(program, target) {
  const { bytes, sources, assets } = program;
  const vm = fromWasm(fs.readFileSync(path.join(root, 'out/vn.wasm')), program);
  const manifest = { namespace: vm.namespace, sha256: sha(bytes), sources, assets, chapters: program.chapters };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  fs.writeFileSync(target + '.map.json', JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , input, namespace, target, option, filename, ...rest] = process.argv;
  if (!target || !target.endsWith('.vnb')) throw Error('node tools/compile.mjs scene.ks my-id out/story.vnb');
  if (option && (!filename || option !== '--rules' || rest.length))
    throw Error('Expected --rules examples/rules.json');
  const names = option ? checkedRules(JSON.parse(fs.readFileSync(filename, 'utf8'))).map(r => r.id) : [];
  const manifest = writeProgram(compileFile(input, identifier(namespace, input), undefined, names), target);
  console.log(target, manifest.sources.length, 'ops', manifest.sha256);
}
