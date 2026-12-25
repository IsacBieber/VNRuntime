import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bake, compileTable } from '../tools/bake.mjs';
const dir = fs.mkdtempSync('out/table-');
const file = name => path.join(dir, name);
const domain = file('trusted.domain.json'),
  target = file('rules.json');
const list = [
  { id: 'twice', from: -2, to: 4, module: 'rules.tjs' },
  { id: '中文', from: 1, to: 1, module: 'rules.tjs' }
];
const write = rows => fs.writeFileSync(domain, JSON.stringify(rows));
const source = code => fs.writeFileSync(file('rules.tjs'), code);
const report = { checked: bake('examples/tide.domain.json', '--check', 'examples/rules.json'), rejected: 0 };
function reject(fn, match) {
  assert.throws(fn, match);
  report.rejected++;
}
try {
  source('function twice(n){ var names=["风灯", "岛"]; return n*names.count; } function zero(n){return 0;}');
  write(list);
  reject(() => compileTable(domain), /函数名/);
  list[1].id = 'zero';
  write(list);
  assert.equal(bake(domain, '--write', target), 8);
  const old = fs.readFileSync(target);
  assert.deepEqual(JSON.parse(old)[0].values, [-4, -2, 0, 2, 4, 6, 8]);
  assert.equal(bake(domain, '--check', target), 8);
  reject(() => bake(domain, '--write', target), { code: 'EEXIST' });
  let n = 0;
  reject(() => compileTable(domain, () => Array(7).fill(n++)), /正序/);
  for (const patch of [
    { id: 'zero' },
    { module: '../bad.tjs' },
    { to: 1022 },
    { to: -4 },
    { from: 1.1 },
    { unknown: true },
    { id: 'bad()' }
  ]) {
    write([{ ...list[0], ...patch }, list[1]]);
    reject(() => compileTable(domain), /函数名|字段|模块|范围/);
  }
  write([list[0]]);
  for (const expr of ['"test"', '2147483648', 'notFound()', '1.25', '1 +']) {
    source('function twice(n){return ' + expr + ';}');
    reject(() => bake(domain, '--write', file('failed.json')), /编译失败/);
    assert(!fs.existsSync(file('failed.json')));
  }
  source('function twice(n){return 7;}');
  reject(() => bake(domain, '--check', target), /不符/);
  assert.deepEqual(fs.readFileSync(target), old);
  source('function echo(n){return n;}');
  for (const edge of [-2147483648, 2147483647]) {
    write([{ id: 'echo', from: edge, to: edge, module: 'rules.tjs' }]);
    assert.deepEqual(compileTable(domain)[0].values, [edge]);
  }
  report.preserved = true;
} finally {
  for (const name of ['trusted.domain.json', 'rules.json', 'rules.tjs'])
    if (fs.existsSync(file(name))) fs.unlinkSync(file(name));
  fs.rmdirSync(dir);
}
fs.writeFileSync('out/bake.json', JSON.stringify(report, null, 2) + '\n');
console.log(report);
