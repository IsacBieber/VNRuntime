import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DecodedCache, readMedia } from '../web/resources.mjs';
import { pack } from '../tools/pack.mjs';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';

const report = { checks: [], audio: [] };
function ok(s) {
  report.checks.push(s);
  console.log('PASS', s);
}
let hits = 0;
const cache = new DecodedCache(
  12,
  async id => {
    hits++;
    if (id === 'missing') throw Error('not found');
    return { id, cost: id === 'huge' ? 20 : 5 };
  },
  v => v.cost
);
cache.pin(['a']);
const [a, b] = await Promise.all([cache.request('a'), cache.request('a')]);
assert.equal(a, b);
assert.equal(hits, 1);
await cache.request('b');
await cache.request('c');
assert.equal(cache.get('b'), undefined);
assert.equal(cache.get('a'), a);
cache.pin(['huge']);
await cache.request('huge');
assert.equal(cache.cost, 20);
cache.pin([]);
assert.equal(cache.cost, 0);
await assert.rejects(cache.request('missing'));
await assert.rejects(cache.request('missing'));
assert.equal(hits, 6);
assert.equal(cache.pending.size, 0);
ok('inflight de-duplication, pinned layers, byte limit and retry');
const media = JSON.parse(fs.readFileSync('out/app/media.json'));
for (const row of media) {
  const data = fs.readFileSync('out/app/' + row.path);
  const host = {
    media: (id, offset) => {
      assert.equal(id, row.path);
      return data.subarray(offset, offset + 192 * 1024).toString('base64');
    }
  };
  assert.deepEqual(Buffer.from(await readMedia(row, host)), data);
  await assert.rejects(readMedia(row, { media: () => '' }));
}
const entry = media[0];
await assert.rejects(readMedia({ ...entry, path: 'elsewhere' }));
await assert.rejects(
  readMedia(entry, { media: (_, n) => Buffer.alloc(entry.size - n, 0).toString('base64') }),
  /digest/
);
ok('all signed-package inputs read back in chunks, invalid paths, empty and corrupted media refused');

// A deliberately small original cue sheet exercises actual Web Audio without
// playing through the user's speakers. The "voice" test uses a bell tone.
const fixture = path.resolve('out/host/audio-case');
fs.mkdirSync(fixture, { recursive: true });
fs.writeFileSync(
  path.join(fixture, 'signals.ks'),
  '[image layer=base storage=poster][playbgm storage=music][voice storage=bell]甲[p][playse storage=click][wait time=200]乙[p][stopbgm time=60]丙[p][s]'
);
fs.writeFileSync(
  path.join(fixture, 'signals.json'),
  JSON.stringify({
    id: 'signals',
    edition: 'r1',
    title: '音频测试',
    subtitle: 'SOUND',
    station: '试音',
    poster: 'poster',
    start: '开始',
    programs: [{ id: 'kag', label: 'KAG', source: 'signals.ks' }],
    assets: {
      poster: '../../media/dusk.png',
      music: '../../media/drift.wav',
      bell: '../../media/signal.wav',
      click: '../../media/relay.wav'
    }
  })
);
pack(path.join(fixture, 'signals.json'), fixture);
await browser(async p => {
  const { open, phase, tap, tool, wait, ev, pause } = controls(p);
  await p.resize(880, 392, true);
  await p.send('Page.addScriptToEvaluateOnNewDocument', {
    source:
      '(' +
      function () {
        window.stats = { starts: [], stops: 0, decodes: 0 };
        const src = AudioBufferSourceNode.prototype,
          ctx = BaseAudioContext.prototype;
        const orig = src.start,
          end = src.stop,
          decode = ctx.decodeAudioData;
        src.start = function (...args) {
          const pcm = this.buffer.getChannelData(0);
          let high = 0;
          for (let i = 0; i < pcm.length; i += 7) high = Math.max(high, Math.abs(pcm[i]));
          window.activeAudio = this.context;
          stats.starts.push({
            loop: this.loop,
            length: +this.buffer.duration.toFixed(2),
            hasSignal: high > 0.001
          });
          return orig.apply(this, args);
        };
        src.stop = function (...args) {
          stats.stops++;
          return end.apply(this, args);
        };
        ctx.decodeAudioData = function (...args) {
          stats.decodes++;
          return decode.apply(this, args);
        };
      }.toString() +
      ')();'
  });
  await open(path.join(fixture, 'index.html'));
  await tap('#start');
  await phase('text');
  await wait('stats.starts.length===2');
  await pause(true);
  await wait('activeAudio.state==="suspended"');
  await pause(false);
  await wait('activeAudio.state==="running"');
  await tool('history');
  await tap('article button');
  await wait('stats.starts.length===3');
  await tap('#close');
  await tap('#field');
  await phase('text');
  await wait('stats.starts.length===4');
  await tool('saveQuick');
  await tap('#field');
  await tool('loadQuick');
  await wait('stats.starts.length===5');
  const stats = await ev('stats');
  report.audio = stats;
  assert.equal(stats.decodes, 3);
  assert.equal(stats.starts.filter(s => s.loop).length, 2);
  assert(stats.starts.every(s => s.hasSignal));
  assert.equal(stats.starts.filter(s => s.length === 0.94).length, 2);
  assert.equal(stats.starts.filter(s => s.length === 0.28).length, 1);
  assert(stats.stops > 0);
  assert.equal(stats.starts[4].loop, true);
});
ok('muted Chrome decoded non-silent PCM, loop, voice replay, pause, load without duplicate SFX');
fs.writeFileSync('out/media-check.json', JSON.stringify(report, null, 2) + '\n');
