import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '../tools/pack.mjs';
import { browser } from '../tools/headless.mjs';
import { mediaFiles } from '../tools/media.mjs';

const paths = JSON.parse(fs.readFileSync('examples/radio.project.json')).assets;
const keys = ['dusk', 'beamsea', 'beambay', 'boat'];
const sources = Object.fromEntries(keys.map(k => [k, paths[k]]));
const { assets, external } = mediaFiles(sources, 'examples', 'out/host/sprites', { inline: true, split: true });
for (const k of keys) assert.deepEqual(assets[k].crop, external[k].crop);
assert(!assets.dusk.crop);
assert(assets.boat.crop[4] * assets.boat.crop[5] < (1600 * 900) / 100);
const wasm = fs.readFileSync('out/frame.wasm').toString('base64');
const exportFn = (file, name) => {
  const mod = bundle(path.resolve(file));
  return '(()=>{' + mod.code + 'return ' + mod.main + '.' + name + ';})()';
};
async function compare(Stage, sharedHost, assets, wasm) {
  const make = (data, host) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 900;
    canvas.getContext('2d', { willReadFrequently: true });
    return new Stage(canvas, data, host);
  };
  const host = sharedHost(Uint8Array.from(atob(wasm), c => c.charCodeAt(0)));
  const old = Object.fromEntries(Object.entries(assets).map(([k, { crop, ...rest }]) => [k, rest]));
  const base = make(old, null),
    normal = make(old, host),
    fast = make(assets, host);
  const layer = (asset, x = 0, y = 0, opacity = 255) => ({ asset, x, y, opacity });
  await base.prepare({ layers: Object.keys(assets).map(k => layer(k)) });
  normal.images = fast.images = base.images;
  const read = stage => new Uint32Array(stage.context.getImageData(0, 0, 1600, 900).data.buffer);
  const report = { frames: 0, crop: assets.boat.crop };
  const match = f => {
    base.draw(f);
    fast.draw(f);
    const a = read(base),
      b = read(fast);
    for (let i = 0; i < a.length; i++)
      if (a[i] !== b[i])
        throw Error(
          'Mismatch ' + report.frames + ' at ' + [i % 1600, Math.floor(i / 1600)] + ' ' + a[i] + ' vs ' + b[i]
        );
    report.frames++;
  };
  const backdrop = layer('dusk'),
    beam = layer('beamsea');
  const motion = { index: 2 };
  const frames = Array.from({ length: 58 }, (_, k) => ({
    motion,
    layers: [backdrop, beam, layer('boat', 90 + Math.trunc((k * 175) / 57))]
  }));
  for (const f of frames) {
    match(f);
    normal.draw({ layers: f.layers });
  }
  if (!fast.backdrop) throw Error('No cached backdrop');
  report.original = { ...normal.stats };
  report.revised = { ...fast.stats };
  match({ layers: frames.at(-1).layers });
  if (fast.backdrop) throw Error('Backdrop retained');
  const tracks = [{ index: 2 }, { index: 3 }];
  for (let n = 0; n < 12; n++) {
    const f = {
      tracks,
      layers: [
        backdrop,
        beam,
        layer('boat', -220 + n * 135, 10, 127 + n * 3),
        layer('boat', 1430 - n * 126, -8, 238 - n * 4),
        layer('boat', 460, 0, 151)
      ]
    };
    match(f);
    if (n === 4) {
      fast.canvas.dispatchEvent(new Event('contextrestored'));
      match(f);
    }
  }
  for (const x of [-263, -218, -148, 0, 0.25, 99, 1451, 1454, 1510])
    match({ layers: [backdrop, beam, layer('boat', x, 99, 93)] });
  match({ layers: [backdrop, layer('beambay')] });
  match({ layers: [backdrop] });
  match({ layers: [] });
  // Equal logical frames, interleaved batches. Software canvas only. Force a
  // readback after EACH frame. A full clear can otherwise discard all
  // preceding unpresented draws, making this an invalid workload.
  const timed = (stage, all) => {
    stage.poster('dusk');
    const t = performance.now();
    for (const f of all) {
      stage.draw(f);
      stage.context.getImageData(f.layers[2].x + 185, 550, 1, 1);
    }
    return (performance.now() - t) / all.length;
  };
  const before = frames.map(f => ({ layers: f.layers })),
    a = [],
    b = [];
  timed(normal, before);
  timed(fast, frames);
  for (let n = 0; n < 9; n++) {
    if (n % 2) {
      b.push(timed(fast, frames));
      a.push(timed(normal, before));
    } else {
      a.push(timed(normal, before));
      b.push(timed(fast, frames));
    }
  }
  report.softwareCanvasMs = {
    frames: frames.length,
    baseline: a,
    optimized: b,
    medianBefore: a.slice().sort((x, y) => x - y)[4],
    medianAfter: b.slice().sort((x, y) => x - y)[4]
  };
  return report;
}
const result = await browser(p =>
  p.evaluate(
    '(' +
      compare.toString() +
      ')(' +
      exportFn('web/media.mjs', 'Stage') +
      ',' +
      exportFn('web/damage.mjs', 'sharedHost') +
      ',' +
      JSON.stringify(assets) +
      ',' +
      JSON.stringify(wasm) +
      ')'
  )
);
assert.equal(result.frames, 84);
assert(result.revised.pixels * 10 < result.original.pixels);
assert(result.revised.partial >= 56);
fs.writeFileSync('out/sprites.json', JSON.stringify(result, null, 2) + '\n');
console.log('Sprite validation', result);
