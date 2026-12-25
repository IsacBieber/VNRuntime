// Explicit developer operation on trusted local modules. This is never run
// by the player or automatically on external project files during packing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { checkedRules } from '../lib/rules.mjs';

const compiler = fileURLToPath(new URL('../out/tjs-win/vntjs_table.exe', import.meta.url));
function invoke(id, from, to, source) {
  const r = spawnSync(compiler, [id, String(from), String(to)], {
    windowsHide: true,
    input: Buffer.from(source, 'utf16le'),
    timeout: 15000,
    maxBuffer: 65536
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(id + ' 编译失败 ' + (r.stderr?.toString('utf8').trim() || r.status));
  const rows = r.stdout.toString('utf8').trim().split(/\r?\n/);
  if (rows.length !== Math.abs(to - from) + 1 || rows.some(s => !/^-?\d+$/.test(s)))
    throw Error('无效的规则输出 ' + id);
  return rows.map(Number);
}

export function compileTable(input, run = invoke) {
  const base = path.dirname(fs.realpathSync(input));
  const domains = JSON.parse(fs.readFileSync(input, 'utf8'));
  if (!Array.isArray(domains) || !domains.length || domains.length > 64) throw Error('规则数量应为 1 至 64');
  const ids = new Set();
  const jobs = domains.map(rule => {
    if (!rule || Object.keys(rule).sort().join(',') !== 'from,id,module,to') throw Error('规则字段错误');
    const { id, module, from, to } = rule;
    if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(id) || ids.has(id))
      throw Error('无效或重复函数名');
    ids.add(id);
    if (typeof module !== 'string' || !/^[A-Za-z0-9_-]+[.]tjs$/.test(module)) throw Error('模块名称无效');
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < -2147483648 ||
      to > 2147483647 ||
      from > to ||
      to - from >= 1024
    )
      throw Error('输入范围无效 ' + id);
    const file = fs.realpathSync(path.join(base, module)),
      stat = fs.statSync(file);
    if (path.dirname(file) !== base || !stat.isFile() || stat.size > 262147) throw Error('模块位置或大小无效');
    const source = new TextDecoder('utf8', { fatal: true }).decode(fs.readFileSync(file));
    if (!source || [...source].length > 65536 || source.includes('\0') || source.includes(')VNTR"'))
      throw Error('模块内容无效');
    return { id, module, from, to, source };
  });
  const contract = jobs.map(({ id, module, from, to, source }) => {
    const values = run(id, from, to, source);
    const repeat = run(id, to, from, source).reverse();
    if (values.length !== to - from + 1 || !isDeepStrictEqual(values, repeat))
      throw Error('正序与逆序结果不同 ' + id);
    return { id, module, from, values };
  });
  checkedRules(contract);
  return contract;
}

export function bake(input, mode, output) {
  if (!['--check', '--write'].includes(mode) || !input || !output || !output.endsWith('.json'))
    throw Error('node tools/bake.mjs <trusted.domain.json> --check|--write <rules.json>');
  if (path.dirname(fs.realpathSync(input)) !== fs.realpathSync(path.dirname(output)))
    throw Error('规则表和模块应在同一目录');
  const contract = compileTable(input);
  if (mode === '--check') {
    if (!isDeepStrictEqual(contract, JSON.parse(fs.readFileSync(output, 'utf8'))))
      throw Error('现有规则表与 TJS2 结果不符');
  } else {
    // No file is opened until both runs are complete. Never overwrite an existing contract.
    fs.writeFileSync(output, JSON.stringify(contract, null, 2) + '\n', { flag: 'wx' });
  }
  return contract.reduce((sum, row) => sum + row.values.length, 0);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const n = bake(...process.argv.slice(2));
  console.log('TJS2', process.argv[3], n, 'inputs checked in both orders');
}
