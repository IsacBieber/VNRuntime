import fs from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { sharedHost, intent } from '../web/damage.mjs';
const source = fs.readFileSync('out/frame.wasm');
const wasm = new WebAssembly.Module(source);
assert.deepEqual(WebAssembly.Module.imports(wasm), []);
const api = new WebAssembly.Instance(wasm, {}).exports;
const host = sharedHost(source);
assert(host);
assert.equal(sharedHost(null), null);
assert.equal(sharedHost(Uint8Array.of(1, 2, 3)), null);
assert.equal(api.vn_frame_version(), 1);
const capacity = api.vn_frame_capacity();
assert.equal(capacity, 16);
const io = new Int32Array(api.memory.buffer, api.vn_frame_buffer(), 4 * capacity);
for (const args of [[0,1,1,0],[1,-1,1,0],[1,1,-1,0],[1,1,17,0],[1,1,0,-1],[32769,1,0,0]])
  assert.equal(api.vn_frame_plan(...args), -1);
assert.equal(host.regions(100,100,[],[{asset:'a',x:1.25,y:0,w:8,h:8}]), null);
const layers = Array.from({length:17}, (_,x) => ({asset:x,x,y:2,w:5,h:5}));
assert.equal(host.regions(100,100,layers,[]), null);

let seed = 0x541cb;
const random = n => {
  seed = (Math.imul(seed, 1664525)+1013904223) >>> 0;
  return seed % n;
};
const cases = [
  [320,240,0,[]],
  [320,240,0,[[1,0,8,9],[2,1,3,2]]],
  [32768,32768,2147483647,[[-2147483648,-2147483648,2147483647,2147483647]]],
  [200,100,4096,[[0,0,30,20],[170,80,200,100]]],
  [512,512,8192,[[0,0,40,40],[42,0,82,40]]]
];
for(let i=0;i<5000;i++) {
  const w=1+random(2304), h=1+random(1440);
  const rr = Array.from({length:random(17)}, () => {
    const x=random(2*w)-Math.floor(w/2), y=random(2*h)-Math.floor(h/2);
    return [x, y, x+random(w+9)-8, y+random(h+9)-8];
  });
  cases.push([w,h,[0,32,4096,8192][i%4],rr]);
}
// A native GL workload, with duplicates folded into repetition counts.
// No screenshot, script, input coordinates, slot labels or save contents.
const trace=JSON.parse(fs.readFileSync('tests/frame-trace.json','utf8'));
assert.equal(trace.schema,1);
const synthetic=cases.length;
const weights=[];
for (const [weight,w,h,n,...values] of trace.cases) {
  assert(weight>0 && n<=16 && values.length===4*n);
  cases.push([w,h,8192,Array.from({length:n},(_,i)=>values.slice(i*4,i*4+4))]);
  weights.push(weight);
}
const expected = [];
const stdin = [];
for (const [w,h,fee,rr] of cases) {
  stdin.push([w,h,rr.length,fee,...rr.flat()].join(' '));
  io.set(rr.flat());
  const n = api.vn_frame_plan(w,h,rr.length,fee);
  assert(n>=0 && n<=rr.length);
  const output=Array.from({length:n}, (_,i) => Array.from(io.slice(4*i,4*i+4)));
  expected.push([n,...output.flat()].join(' '));
  for(const [x,y,r,b] of output) assert(x>=0 && y>=0 && r<=w && b<=h && x<r && y<b);
  for(const [x,y,r,b] of rr) {
    const left=Math.max(x,0), top=Math.max(y,0), right=Math.min(r,w), bottom=Math.min(b,h);
    if (left>=right || top>=bottom) continue;
    assert(output.some(([l,t,a,d])=>l<=left && t<=top && a>=right && d>=bottom));
  }
}
assert.equal(expected[3].split(' ')[0],'2');
assert.equal(expected[4].split(' ')[0],'1');
let inputCases=0;
for(const up of [-85,-32,-15,-14.5,0,14.5,15,32,42,42.01,73,74,75,150])
  for(let x=0;x<=160;x+=0.5) for(const y of [Math.abs(up),Math.max(88,Math.abs(up))]) {
    const scene = up>=74 && 2*up>=3*x ? 2 : (x<=32 && y<=32 ? 1 : 0);
    assert.equal(api.vn_input_end(1,up,x,y),scene);
    assert.equal(intent(host,up,x,y),intent(null,up,x,y));
    inputCases+=2;
  }
assert.equal(api.vn_input_end(1,NaN,1,1),0);
assert.equal(api.vn_input_end(500,100,0,100),0);
const native=process.argv.includes('--native');
if(native) {
  const windows=process.platform==='win32';
  const exe='out/host/regions'+(windows?'.exe':'');
  fs.mkdirSync('out/host',{recursive:true});
  execFileSync('g++',['-std=c++17','-O2','-Icore','-Wall','-Wextra','-Werror',
    'tests/regions.cpp',...(windows?['-static']:[]),'-o',exe]);
  const output=execFileSync(exe,[],{input:stdin.join('\n')+'\n',encoding:'utf8',maxBuffer:4*1024*1024});
  assert.deepEqual(output.trim().split(/\r?\n/),expected);
}
const glFrames=weights.reduce((a,b)=>a+b,0);
assert(glFrames>500 && weights.length>100);
const result={regions:cases.length,synthetic,glFrames,glUnique:weights.length,inputCases,native,wasmBytes:source.length};
fs.writeFileSync('out/regions.json',JSON.stringify(result,null,2)+'\n');
console.log(result);
