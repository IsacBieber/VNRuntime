import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bundle } from '../tools/pack.mjs';
import { browser } from '../tools/headless.mjs';

// Exercise the shipping bundle, including LRU lookup, clipping and dissolves.
// Every frame is compared with the original full-canvas composition.
function exercise(Stage, sharedHost, bytes) {
  const canvas = (width=320,height=180) => Object.assign(document.createElement('canvas'),{width,height});
  const view=canvas(), reference=canvas();
  for(const c of [view,reference]) c.getContext('2d',{willReadFrequently:true});
  const engine=sharedHost(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)));
  if(!engine) throw Error('Expected WASM');
  const candidate=new Stage(view,{},engine);
  const baseline=new Stage(reference,{});
  let seed=397;
  const rnd=n=>(seed=(Math.imul(1664525,seed)+1013904223)>>>0)%n;
  const images=new Map();
  for(const [id,w,h] of [['a',320,180],['b',91,113],['c',47,89],['d',55,14],['e',96,88]]) {
    const c=canvas(w,h),ctx=c.getContext('2d');
    Object.assign(c,{naturalWidth:w,naturalHeight:h});
    for(let i=0;i<37;i++) {
      ctx.fillStyle='rgba('+rnd(256)+','+rnd(256)+','+rnd(256)+','+(rnd(101)/100)+')';
      ctx.fillRect(rnd(w)-5,rnd(h)-5,rnd(w),rnd(h));
    }
    images.set(id,c);
  }
  for(const s of [candidate,baseline]) s.images=images;
  let frames=0, bytesChecked=0;
  function equal() {
    const pixels=c=>new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer);
    const a=pixels(reference), b=pixels(view);
    for(let i=0;i<a.length;i++) if(a[i]!==b[i]) throw Error('Difference: frame '+frames+' x '+(i%view.width)+' y '+Math.floor(i/view.width)+' got '+b[i]+' expected '+a[i]);
    frames++;
    bytesChecked+=a.byteLength;
  }
  const render=f=>{
    // Reference does not take the candidate's static scene shortcut.
    baseline.key=null;
    baseline.draw(f);
    candidate.draw(f);
    equal();
  };
  const layer=(asset,x,y,opacity=255)=>({asset,x,y,opacity});
  const bg=layer('a',0,0), bar=layer('d',222,161,185);
  const still=[bg,layer('b',30,7,135),bar];
  for(const s of [candidate,baseline]) s.poster('a');
  equal();
  render({layers:still});
  const initial=candidate.drawCount;
  render({layers:structuredClone(still)});
  if(candidate.drawCount!==initial) throw Error('Redundant draw');
  for(let i=0;i<108;i++)
    render({layers:[bg,layer('b',-110+4*i,31,117),layer('c',95,73,180),bar]});
  const sparse={...candidate.stats,referencePixels:109*320*180};
  for(const layers of [[],still,[bar],[],[bg],[bg,layer('c',12,9,0)],[bg,layer('c',12,9,1)]])
    render({layers});
  for(let i=0;i<220;i++) {
    const count=rnd(8), layers=i%3 ? [bg] : [];
    for(let j=0;j<count;j++) layers.push(layer('bcde'[rnd(4)],rnd(485)-97,rnd(271)-70,rnd(256)));
    render({layers});
    if(i%9===0) render({layers:layers.slice().reverse()});
  }
  for(let i=0;i<=15;i++) render({before:still,layers:[bar,bg],mix:i/15});
  render({layers:still});
  for(const c of [reference,view]) { c.width=247; c.height=152; }
  render({layers:still});
  render({layers:[bg,layer('e',1.5,44),bar]});
  render({layers:[bg,layer('e',1.5,44),layer('d',14,49,110)]});
  view.getContext('2d').clearRect(0,0,view.width,view.height);
  view.dispatchEvent(new Event('contextrestored'));
  render({layers:[bg,layer('e',1.5,44),layer('d',14,49,110)]});
  render({layers:[bg,layer('e',11,54),bar]});
  for(const s of [candidate,baseline]) s.poster('a');
  equal();
  render({layers:still});
  return {frames,bytesChecked,sparse,all:candidate.stats};
}
const a=bundle(path.resolve('web/media.mjs'));
const b=bundle(path.resolve('web/damage.mjs'));
const bytes=fs.readFileSync('out/frame.wasm').toString('base64');
const result=await browser(p=>p.evaluate('('+exercise.toString()+')((()=>{'+a.code+'return '+a.main+'.Stage;})(),(()=>{'+b.code+'return '+b.main+'.sharedHost;})(),'+JSON.stringify(bytes)+')'));
assert(result.frames>380 && result.sparse.partial>90 && result.sparse.pixels<result.sparse.referencePixels/3);
fs.writeFileSync('out/paint.json',JSON.stringify(result,null,2)+'\n');
console.log(result);
