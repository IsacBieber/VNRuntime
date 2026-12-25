// Validate controls and all linked local measurements in a muted, isolated profile.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { browser } from '../tools/headless.mjs';
const base = path.resolve(process.argv[2] || 'out/comparison/results');
const info = JSON.parse(fs.readFileSync(path.join(base, 'summary.json'), 'utf8'));
const linux = fs.existsSync(path.join(base, 'linux/verified.json'));
const countLinux = linux
  ? ['engine_scene_sse2', 'engine_scene_avx2', 'tjs_speed'].filter(k =>
      fs.existsSync(path.join(base, 'linux/' + k + '.json'))
    )
  : [];
const expected =
  countLinux.reduce((n, k) => n + Object.keys(info.summary[k]).length, 0) +
  Object.values(info.summary).reduce((n, k) => n + Object.keys(k).length, 0);
await browser(async ({ evaluate, navigate, resize, shot }) => {
  for (const [w, h] of [
    [1240, 950],
    [1024, 768],
    [768, 1024],
    [390, 840],
    [320, 640]
  ]) {
    await resize(w, h);
    await navigate(path.join(base, 'index.html'));
    if (process.env.VN_CAPTURE && (w === 1240 || w === 390))
      await shot(path.join(process.env.VN_CAPTURE, 'report-' + w + '.png'));
    const data = await evaluate(`(()=>{
      const assert=(ok,s)=>{if(!ok)throw Error(s)};
      const touch=(id,k)=>document.querySelector('#'+id+' [data-key="'+k+'"]').click();
      const range=()=>document.documentElement.scrollWidth-window.innerWidth;
      const count=()=>document.querySelectorAll('.trow:not(:first-child)').length;
      const links=new Set();
      const title=()=>document.querySelector('#headline .value').textContent;
      const first=title();
      const initial=count();
      let overflow=range();
      for(const mode of ['kr','vn']){
        touch('base',mode);
        for(const metric of ['p95_ns','median_ns']){
          touch('metric',metric);
          for(const feature of ['sse2','avx2']){
            touch('isa',feature);
            overflow=Math.max(overflow,range());
            assert(document.querySelectorAll('[aria-pressed=true]').length===3,'toggle');
            assert(document.querySelectorAll('#trend polyline').length===2,'trend');
            assert(!document.body.textContent.includes('NaN'),'invalid number');
            for (const el of document.links)links.add(el.getAttribute('href'));
          }
        }
      }
      touch('isa','sse2');
      return {overflow,first,sse:title(),rows:initial+count(),links:[...links],dots:document.querySelectorAll('#trend circle').length};
    })()`);
    assert.equal(data.rows, expected);
    assert.equal(data.dots, info.pairs * 2);
    assert.equal(data.overflow, 0);
    assert.equal(data.links.length, Object.keys(info.summary).length + 1 + (linux ? countLinux.length + 1 : 0));
    for (const url of data.links)
      assert.match(url, /^(?:linux\/)?[a-z0-9_]+\.json$/), assert.ok(fs.existsSync(path.join(base, url)));
    const signed = n => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
    assert.equal(data.first, signed(info.summary.engine_scene_avx2.scene64.paired_change_pct));
    assert.equal(data.sse, signed(info.summary.engine_scene_sse2.scene64.paired_change_pct));
    console.log(w, data.rows, 'rows', data.links.length, 'local data files', data.overflow, 'overflow');
  }
});
