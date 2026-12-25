import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { browser } from '../tools/headless.mjs';
import { pack } from '../tools/pack.mjs';
import { controls } from './ui-kit.mjs';

const fixture = path.resolve('out/host/recovery-case');
fs.mkdirSync(fixture, { recursive: true });
fs.writeFileSync(
  path.join(fixture, 'broken.ks'),
  '安全位置[p]\n[wait time=75]\n[eval exp="f.v1 = 1 / 0"]\n未提交[p]'
);
fs.writeFileSync(
  path.join(fixture, 'project.json'),
  JSON.stringify({
    id: 'recovery',
    edition: 'r1',
    title: '错误恢复',
    subtitle: 'FAULT',
    station: '测试',
    poster: 'poster',
    start: '开始',
    programs: [{ id: 'kag', label: 'KAG', source: 'broken.ks' }],
    assets: { poster: '../../media/dusk.png' }
  })
);
pack(path.join(fixture, 'project.json'), fixture);
await browser(async p => {
  const { open, phase, tap, wait, ev, msg, text } = controls(p);
  await p.resize(880, 392, true);
  await open(path.join(fixture, 'index.html'));
  await tap('#start');
  assert.equal(await msg(), '安全位置');
  await ev(
    'window.retries=0;new MutationObserver(()=>window.retries++).observe(document.getElementById("reason"),{childList:true});true'
  );
  await tap('#field');
  await wait('!document.getElementById("fault").hidden');
  assert.match(await text('#reason'), /broken.ks:3.*ARITHMETIC/);
  await p.sleep(390);
  assert.equal(await ev('retries'), 1);
  await tap('#retry');
  await p.sleep(220);
  assert.equal(await ev('retries'), 2);
  await tap('#abortScene');
  await phase('title');
  await tap('#resume');
  assert.equal(await msg(), '安全位置');
});
fs.writeFileSync(
  'out/recovery.json',
  JSON.stringify({ automaticAttempts: 1, explicitRetries: 1, source: 'broken.ks:3', restored: true }) + '\n'
);
console.log('PASS timer error freezes once, names the exact line, manual retry and previous stable checkpoint');
