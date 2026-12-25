import fs from 'node:fs';
import assert from 'node:assert/strict';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';
fs.mkdirSync('out/ui', { recursive: true });
const samples = [];
await browser(async p => {
  const { ev, open, shot, tap, phase, wait, tool } = controls(p);
  await p.resize(880, 392, true);
  await open();
  const sizes = [
    [880, 392],
    [1280, 720],
    [640, 360],
    [1024, 768],
    [390, 844],
    [360, 640],
    [768, 1024],
    [540, 960],
    [720, 720],
    [540, 320],
    [920, 412]
  ];
  async function sweep(mode) {
    for (const [w, h] of sizes) {
      await p.resize(w, h, w < 1000);
      await ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const row = await ev(String.raw`(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const buttons=[...document.querySelectorAll('button:not([hidden])')].filter(el=>el.getBoundingClientRect().width);
        const issues=[];
        const stage=rect('#stage');
        for(const b of buttons){
          const r=b.getBoundingClientRect(),name=b.id||b.textContent;
          // During choices the center is intentionally occupied by the options. Check
          // the upper gesture region of the underlying surface and each option separately.
          const y=(name==='field'&&rect('#question').width) ? .055 : .5;
          if(!b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height*y)))issues.push('covered '+name);
          if(r.left<stage.left-1||r.top<stage.top-1||r.right>stage.right+1||r.bottom>stage.bottom+1)issues.push('clipped '+name);
          if(r.height<35||r.width<35)issues.push('tiny '+name);
          if(b.scrollWidth>b.clientWidth+2)issues.push('overflow '+name);
        }
        const m=rect('#message'),q=rect('#question'),g=rect('#tools'),a=rect('.actions'),mast=rect('.mast');
        if(m.width&&m.bottom>g.top+1)issues.push('message touches buttons');
        if(q.width&&q.bottom>g.top+1)issues.push('question touches buttons');
        if(mast.width&&mast.bottom>a.top)issues.push('title touches buttons');
        if(a.width&&a.bottom>rect('footer').top)issues.push('actions touch footer');
        return {issues,minButton:Math.round(Math.min(...buttons.filter(b=>b.closest('nav')).map(b=>b.getBoundingClientRect().height),1000))};
      })()`);
      if (
        row.issues.length ||
        [
          [880, 392],
          [390, 844],
          [768, 1024],
          [640, 360],
          [1280, 720]
        ].some(d => w === d[0])
      )
        await shot(mode + '-' + w + 'x' + h);
      samples.push({ mode, w, h, ...row });
    }
  }
  await tap('#start');
  await phase('text');
  await sweep('line');
  await tool('home');
  await tap('#content .primary');
  await phase('title');
  await wait('!document.getElementById("resume").hidden');
  await sweep('title');
  await tap('#resume');
  await tool('fast');
  await phase('choice');
  await sweep('choice');
});
fs.writeFileSync('out/layout.json', JSON.stringify(samples, null, 2) + '\n');
console.log(
  samples.length,
  'layouts',
  samples.filter(s => s.issues.length)
);
assert(samples.every(s => !s.issues.length));
