import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';

const sandbox = fs.mkdtempSync('out/host/export-');
let verifiedCopy;
const source =
  fs.existsSync('out/host/from-jvm.vnsave') && !process.argv.includes('--web-only')
    ? 'from-jvm.vnsave'
    : 'portable.vnsave';
const file = path.resolve('out/host', source),
  record = JSON.parse(fs.readFileSync(file));
const report = { source, checks: [] };
fs.mkdirSync('out/ui', { recursive: true });
await browser(async p => {
  const { ev, open, tap, tool, text, wait, phase, msg, shot } = controls(p);
  await p.resize(880, 392, true);
  await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
  await p.allowDownloads(sandbox);
  await open();
  const choose = async filename => {
    const { root } = await p.send('DOM.getDocument');
    const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
    await p.send('DOM.setFileInputFiles', { nodeId, files: [filename] });
  };
  assert.equal(await text('#loadHome'), '导入存档');
  await tap('#formats button:nth-child(2)');
  await tap('#loadHome');
  await choose(file);
  await wait('document.getElementById("toast").textContent.includes("脚本格式")');
  assert.equal(await ev('document.getElementById("resume").hidden'), true);
  report.checks.push('wrong adapter ignored');
  await tap('#formats button:first-child');
  await tap('#loadHome');
  await choose(file);
  await wait('document.getElementById("sheetTitle").textContent==="导入存档"');
  await shot('transfer-preview');
  assert((await text('#content p')).includes(record.value.caption));
  await tap('#content .secondary');
  await phase('title');
  assert.equal(await ev('Object.keys(localStorage).some(k=>k.endsWith(":incoming"))'), false);
  report.checks.push('cancel leaves local slots unchanged');
  await tap('#loadHome');
  await choose(file);
  await wait('!document.getElementById("scrim").hidden && !!document.querySelector("#content .primary")');
  await tap('#content .primary');
  await phase('text');
  assert.equal(await msg(), record.value.caption);
  assert.equal(await ev('Object.keys(localStorage).filter(k=>k.startsWith("vn:")).length'), 1);
  report.checks.push('restore to the exact saved line');
  await tool('save');
  await shot('transfer-menu');
  await tap('#transfer');
  for (let i = 0; i < 250 && ![...p.downloads.values()].some(d => d.state === 'completed'); i++)
    await p.sleep(30);
  assert.equal(p.downloads.size, 1);
  const [event] = p.downloads.values();
  assert.equal(event.state, 'completed');
  const names = fs.readdirSync(sandbox);
  assert.equal(names.length, 1);
  assert.match(names[0], /^radio-kag-\d+\.vnsave$/);
  const full = path.join(sandbox, names[0]);
  const downloaded = JSON.parse(fs.readFileSync(full));
  assert.equal(downloaded.value.raw, record.value.raw);
  assert.equal(downloaded.scope, record.scope);
  report.checks.push('browser download contains identical snapshot bytes');
  verifiedCopy = full;
  assert.equal(event.receivedBytes, fs.statSync(full).size);
  await tap('#close');
  await tap('#field');
  await phase('text');
  assert.notEqual(await msg(), record.value.caption);
  report.checks.push('resumed and advanced');
  await tool('load');
  await shot('external-slot');
  assert.match(await text('#content button:last-child'), /外部存档/);
});
// Do not unlink while the download manager still owns its target.
assert.equal(JSON.parse(fs.readFileSync(verifiedCopy)).value.raw, record.value.raw);
fs.unlinkSync(verifiedCopy);
fs.rmdirSync(sandbox);
fs.writeFileSync('out/transfer-ui.json', JSON.stringify(report, null, 2) + '\n');
console.log('PASS', source, report.checks);
