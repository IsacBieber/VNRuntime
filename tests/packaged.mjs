// Read the signed package in a real JVM and drive its page via touch. Only the
// WebView transport is substituted. No phone, APK installation or WAN access.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';
import { playLantern } from './lantern-ui.mjs';

const postcard = process.argv.includes('--postcard');
const lantern = process.argv.includes('--lantern');
const meta = JSON.parse(
  fs.readFileSync(
    lantern ? 'out/android-lantern.json' : postcard ? 'out/android-postcard.json' : 'out/android-check.json'
  )
);
const apk = 'out/' + meta.filename;
const sha = createHash('sha256').update(fs.readFileSync(apk)).digest('hex');
assert.equal(meta.sha256, sha);
const java = fs.readFileSync('out/jni/java.txt', 'utf8').trim();
const cp = ['out/tjs-win', 'out/jni'].join(path.delimiter);
const proc = spawn(
  java,
  [
    '-Xcheck:jni',
    '-XX:-UsePerfData',
    '-Djava.library.path=' + (postcard ? 'out/jni' : cp),
    '-cp',
    cp,
    'local.vnruntime.host.PackagedHost',
    apk
  ],
  { windowsHide: true }
);
const lines = createInterface({ input: proc.stdout }),
  exit = once(proc, 'exit');
let errors = '';
proc.stderr.on('data', data => {
  errors += data.toString().slice(0, 256);
});
const report = {
  sha256: sha,
  host: 'Desktop JVM and JNI, Chromium, test-only loopback WebView transport',
  installed: false,
  checks: []
};
const expected = JSON.parse(fs.readFileSync('examples/radio.project.json'));
const web = postcard || lantern ? null : JSON.parse(fs.readFileSync('out/browser.json', 'utf8'));
const good = note => {
  report.checks.push(note);
  console.log('PASS', note);
};
function transport(token) {
  // Expose the same calls as the installed application's JavascriptInterface.
  const stats = (window.calls = {
    steps: [],
    requests: [],
    chunks: 0,
    rules: [],
    fail: false,
    fallback: false
  });
  const nativeFetch = window.fetch;
  window.fetch = (name, opts) => {
    stats.requests.push(name);
    if (stats.fail || stats.fallback) return Promise.reject(Error('test offline media'));
    return nativeFetch(name, opts);
  };
  function invoke(name, args) {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/test', false);
    xhr.setRequestHeader('X-Session', token);
    xhr.send([name, ...args].join('\n'));
    if (xhr.status !== 200) throw Error('test bridge ' + name);
    return xhr.responseText;
  }
  const api = (window.VNHost = {});
  // Only the OS file picker is replaced. Use the production size and Base64
  // checks, including a pause and a delayed activity callback on re-entry.
  api.document = (ticket, outgoing) => {
    const response = invoke('document', [outgoing || window.desktopFile]);
    if (outgoing) window.phoneFile = response;
    window.vnPause(true);
    setTimeout(() => {
      window.vnDocument(ticket + 1, 0, 'bad');
      window.vnDocument(ticket, 0, outgoing ? '' : response);
      window.vnPause(false);
    }, 40);
  };
  for (const name of [
    'activate',
    'step',
    'view',
    'history',
    'capture',
    'install',
    'saveBytes',
    'validate',
    'errorPC',
    'rule',
    'media'
  ]) {
    api[name] = (...args) => {
      if (name === 'step') stats.steps.push(args[0]);
      if (name === 'rule') stats.rules.push(args[1]);
      if (name === 'media') {
        if (stats.fail) return '';
        stats.chunks++;
      }
      const v = invoke(name, args);
      return ['view', 'history', 'capture', 'media'].includes(name) ? v : Number(v);
    };
  }
}
try {
  const line = await Promise.race([
    once(lines, 'line').then(([s]) => s),
    exit.then(() => ''),
    sleep(8000, '', { ref: false })
  ]);
  assert(/^\d+ [a-f\d-]+$/.test(line), errors || 'Server not ready');
  const [port, token] = line.split(' ');
  fs.mkdirSync('out/ui', { recursive: true });
  await browser(async p => {
    const { ev, phase, wait, shot, msg, tool, pick, tap, digest, text } = controls(p);
    await p.resize(880, 392, true);
    await p.send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + transport.toString() + ')(' + JSON.stringify(token) + ');'
    });
    const navigate = async () => {
      await p.send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/index.html' });
      await wait(
        'document.getElementById("boot")?.hidden===true&&document.getElementById("stage")?.dataset.phase==="title"'
      );
    };
    await navigate();
    assert.equal(await text('#platform'), 'Android');
    const title = await ev('calls.requests.slice()');
    assert.equal(title.length, 1);
    assert(title[0].endsWith('.png'));
    report.titleMedia = title.length;
    assert.equal(await ev('VNHost.media("misc.bin",0)'), '');
    assert.equal(await ev('VNHost.media(calls.requests[0],1)'), '');
    good('only poster opened at title, only packaged media exposed');
    if (lantern) {
      report.scene = await playLantern(p, navigate);
      assert.deepEqual(report.scene, JSON.parse(fs.readFileSync('out/lantern.json')));
      assert.deepEqual(await ev('calls.rules'), [1, 1, 1]);
      good('five-layer KAG and BGI, paused frame, restored nested scene, both endings, TJS2 calls');
      return;
    }
    if (postcard) {
      const orig = JSON.parse(fs.readFileSync('out/android-check.json', 'utf8'));
      for (const abi of ['arm64-v8a', 'x86_64']) {
        const key = 'lib/' + abi + '/libvnbridge.so';
        assert.equal(orig.entries[key], meta.entries[key]);
        assert.equal(meta.entries['lib/' + abi + '/libvnrules.so'], undefined);
        assert(orig.entries['lib/' + abi + '/libvnrules.so']);
      }
      assert.equal(orig.entries['classes.dex'], meta.entries['classes.dex']);
      assert.notEqual(orig.package, meta.package);
      assert.notEqual(orig.signer, meta.signer);
      good('same shell DEX and both native core hashes, separate application identity, TJS absent');
      assert.equal(await text('#title'), '退潮来信');
      await tap('#start');
      await phase('text');
      await tap('#field');
      const saved = await msg();
      assert.match(saved, /明信片/);
      await tool('save');
      await tap('#content button:first-child');
      await p.send('Page.navigate', { url: 'about:blank' });
      await p.sleep(40);
      await navigate();
      await tap('#loadHome');
      await tap('#content button:first-child');
      assert.equal(await msg(), saved);
      await tap('#field');
      await phase('choice');
      await pick(1);
      await tool('fast');
      await phase('end');
      assert.equal(await text('#endTitle'), '十年之约');
      assert.deepEqual(await ev('calls.rules'), []);
      good('nested save in KAG/BGI/KAG and return through both calls, no TJS2');
      return;
    }
    await tap('#start');
    await phase('text');
    await tap('#field');
    await tool('saveQuick');
    await tap('#field');
    await phase('timer');
    await tap('#field');
    await phase('text');
    await tool('loadQuick');
    assert.match(await msg(), /呼号/);
    await tool('fast');
    await phase('choice');
    const resume = () => ev('localStorage[Object.keys(localStorage).find(k=>k.endsWith(":resume"))]');
    const beforeFailure = await resume();
    await ev('calls.fail=true');
    await pick(0);
    await wait('!document.getElementById("fault").hidden');
    const stepCount = await ev('calls.steps.length');
    assert.equal(await resume(), beforeFailure);
    await shot('package-missing');
    await ev('calls.fail=false;calls.fallback=true');
    await tap('#retry');
    await phase('text');
    assert.match(await msg(), /小船/);
    assert.equal(await ev('calls.steps.length'), stepCount);
    assert.equal(await digest(), web.snapshots.kag[0][1]);
    assert(await ev('calls.chunks>2'));
    good('missing image blocks commit to storage, retry via Java media chunks does not advance twice');
    await ev('calls.fallback=false;calls.steps=[];true');
    await tap('#field');
    await phase('timer');
    await phase('text');
    assert.equal(await ev('calls.steps.length'), 2);
    assert.equal(await digest(), web.snapshots.kag[0][2]);
    await tap('#field');
    await phase('timer');
    await phase('text');
    assert.deepEqual(await ev('calls.rules'), [1]);
    assert.equal(await digest(), web.snapshots.kag[0][3]);
    await tool('fast');
    await phase('choice');
    await pick(0);
    await tool('fast');
    await phase('end');
    assert.equal(await text('#endTitle'), expected.endings[0]);
    assert.equal(await digest(), web.snapshots.kag[0].at(-1));
    good('KAG on real JNI, TJS2 branch and two calls for movement including initiating tap');
    await tap('#backTitle');
    await tap('#formats button:nth-child(2)');
    await tap('#start');
    await tool('fast');
    await phase('choice');
    await pick(1);
    await tool('save');
    await tap('#content button:first-child');
    assert.equal(await digest(), web.snapshots.bgi[3][1]);
    await tool('fast');
    await phase('choice');
    await pick(1);
    await tool('fast');
    await phase('end');
    assert.equal(await text('#endTitle'), expected.endings[3]);
    assert.equal(await digest(), web.snapshots.bgi[3].at(-1));
    report.calls = await ev('calls');
    assert.deepEqual(report.calls.rules, [1, 2]);
    assert(report.calls.requests.some(name => name.endsWith('.wav')));
    good('BGI on real JNI, second TJS2 result, same ending pixels as WebAssembly');
    await p.send('Page.navigate', { url: 'about:blank' });
    await p.sleep(80);
    await navigate();
    await tap('#loadHome');
    await tap('#content button:first-child');
    await phase('text');
    assert.match(await msg(), /旧码头/);
    assert.equal(await digest(), web.snapshots.bgi[3][1]);
    good('reload package page, select saved adapter and restore manual save');
    await tool('home');
    await tap('#content .primary');
    await phase('title');
    await tap('#formats button:nth-child(1)');
    const file = fs.readFileSync('out/host/portable.vnsave');
    await ev('window.desktopFile=' + JSON.stringify(file.toString('base64')) + ';true');
    await tap('#loadHome');
    await tap('#transfer');
    await wait('document.getElementById("sheetTitle").textContent==="导入存档"');
    assert.match(await text('#content p'), /呼号/);
    await tap('#content .primary');
    await phase('text');
    assert.match(await msg(), /呼号/);
    await tap('#field');
    await phase('timer');
    await tap('#field');
    await phase('text');
    await tool('save');
    await tap('#transfer');
    await wait('!!window.phoneFile');
    await wait('document.getElementById("toast").textContent==="已导出当前进度"');
    const phone = Buffer.from(await ev('window.phoneFile'), 'base64');
    const record = JSON.parse(phone);
    assert.equal(record.scope, JSON.parse(file).scope);
    assert.equal(record.value.caption, await msg());
    fs.writeFileSync('out/host/from-jvm.vnsave', phone);
    good('desktop file read by packaged page through desktop JNI, Java document round trip with pause');
    assert.deepEqual(p.errors, []);
  });
} finally {
  proc.stdin.end('\n');
  lines.close();
  await Promise.race([exit, sleep(3000, undefined, { ref: false })]);
  if (proc.exitCode === null) proc.kill();
}
assert.equal(errors, '');
fs.writeFileSync(
  lantern ? 'out/packaged-lantern.json' : postcard ? 'out/packaged-postcard.json' : 'out/packaged.json',
  JSON.stringify(report, null, 2) + '\n'
);
