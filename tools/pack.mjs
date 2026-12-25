// Build an offline player from a data-only project. Only the repository's
// own trusted host modules are bundled. Project files cannot import code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, compileFile, writeProgram } from './compile.mjs';
import { identifier } from '../lib/ir.mjs';
import { createHash } from 'node:crypto';
import { checkedRules } from '../lib/rules.mjs';
import { manifest } from '../lib/session.mjs';
import { checkHost } from './host.mjs';
import { mediaFiles } from './media.mjs';

export function bundle(entry) {
  let code = '';
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const id = '_vnr' + cache.size;
    cache.set(file, id);
    const names = [];
    const source = fs
      .readFileSync(file, 'utf8')
      .replace(/^import \{([^}]*)\} from ['"](.+)['"];?\s*$/gm, (_, bindings, rel) => {
        const dep = load(path.resolve(path.dirname(file), rel));
        return 'const {' + bindings.replace(/\s+as\s+/g, ':') + '}=' + dep + ';';
      })
      .replace(/^export ((?:async )?(?:class|function|const)) (\w+)/gm, (_, type, name) => {
        names.push(name);
        return type + ' ' + name;
      });
    if (/^(import|export) /m.test(source)) throw Error('Unsupported host module ' + file);
    code += 'const ' + id + '=(()=>{\n' + source + '\nreturn {' + names.join(',') + '};\n})();\n';
    return id;
  }
  const main = load(entry);
  return { main, code };
}
const string = (s, key) => {
  if (typeof s !== 'string' || !s.trim()) throw Error('Invalid project field ' + key);
  return s;
};
export function pack(file, out, { native = false, split = false } = {}) {
  checkHost();
  const base = path.dirname(file),
    json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const info = {};
  const rules = checkedRules(
    json.rules ? JSON.parse(fs.readFileSync(path.resolve(base, json.rules), 'utf8')) : []
  );
  for (const key of ['id', 'edition', 'title', 'subtitle', 'station', 'start', 'poster'])
    info[key] = string(json[key], key);
  for (const key of ['id', 'edition']) identifier(info[key], key);
  info.endings = (json.endings ?? []).map(s => string(s, 'ending'));
  const { assets, external, types } = mediaFiles(json.assets, base, out, {
    inline: !split,
    split: native || split
  });
  if (types[info.poster] !== 'image') throw Error('Missing poster ' + info.poster);
  const used = new Set();
  if (!Array.isArray(json.programs) || !json.programs.length || json.programs.length > 32)
    throw Error('Expected 1 to 32 scripts');
  const files = [];
  const programs = json.programs.map(({ id, label, source }, i) => {
    identifier(id, 'program');
    string(label, 'label');
    if (used.has(id)) throw Error('Duplicate program ' + id);
    used.add(id);
    const program = compileFile(
      path.resolve(base, source),
      info.id,
      types,
      rules.map(r => r.id)
    );
    const vnb = path.join(out, 'story' + i + '.vnb');
    files.push(vnb);
    const meta = writeProgram(program, vnb);
    const sha = rules.length
      ? createHash('sha256').update(meta.sha256).update(JSON.stringify(rules)).digest('hex')
      : meta.sha256;
    manifest(info.id, info.edition, id, sha);
    return { id, label, sha, data: Buffer.from(program.bytes).toString('base64'), sources: meta.sources };
  });
  const { main, code } = bundle(path.join(root, 'web/player.mjs'));
  const html = fs.readFileSync(path.join(root, 'web/player.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/player.css'), 'utf8');
  const hostWasm = fs.readFileSync(path.join(root, 'out/frame.wasm')).toString('base64');
  const build = (name, wasm, assets) => {
    const raw = JSON.stringify({ info, assets, rules, programs, wasm, hostWasm }).replaceAll('<', '\\u003c');
    const script =
      '"use strict";\n(()=>{\n' +
      code +
      '\n' +
      main +
      '.boot(' +
      raw +
      ').catch(e=>{document.getElementById("boot").textContent="打开失败 · "+e.message;console.error(e.message)});\n})();';
    if (/<\/script/i.test(script)) throw Error('Unsafe inline source');
    fs.writeFileSync(
      path.join(out, name),
      html.replace('/* @style */', () => css).replace('/* @program */', () => script)
    );
  };
  build(
    'index.html',
    fs.readFileSync(path.join(root, 'out/vn.wasm')).toString('base64'),
    split ? external : assets
  );
  if (native) build('android.html', '', external);
  return files;
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [, , input = 'examples/radio.project.json', out = 'out/app'] = process.argv;
  console.log(
    pack(input, out, { native: process.argv.includes('--android'), split: process.argv.includes('--split') })
  );
}
