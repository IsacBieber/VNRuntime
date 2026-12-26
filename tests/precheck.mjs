import assert from 'node:assert/strict';
import { createTextPrecheck } from '../web/precheck.mjs';

class Clock {
  time = 0;
  seq = 0;
  timers = new Map();
  setTimeout(callback, wait) {
    const job = ++this.seq;
    this.timers.set(job, { callback, at: this.time + wait });
    return job;
  }
  clearTimeout(job) { this.timers.delete(job); }
  advance(delta) {
    const end = this.time + delta;
    for (;;) {
      const task = [...this.timers].filter(([, t]) => t.at <= end).sort((a,b) => a[1].at - b[1].at)[0];
      if (!task) break;
      this.time = task[1].at;
      this.timers.delete(task[0]);
      task[1].callback();
    }
    this.time = end;
  }
}
class Worker {
  stopped = 0;
  postMessage(job) { this.job = job; }
  reply(replace = {}) {
    this.onmessage({data:{type:'validated', key:this.job.key, ok:true, ...replace}});
  }
  terminate() { ++this.stopped; }
}
const key = 'k', text = 'x'.repeat(524288);
let checks = 0;
function fixture(run, spawn = () => new Worker()) {
  const clock = new Clock(), workers = [];
  const check = createTextPrecheck(() => {
    const w = spawn(); workers.push(w); return w;
  }, clock);
  run({check, clock, workers});
  assert.equal(clock.timers.size,0);
  for (const w of workers) assert.equal(w.stopped, 1);
  ++checks;
}
function launch({check,clock,workers},signal) {
  check.schedule(key,text,text.length,signal);clock.advance(101);
  assert.deepEqual(workers[0].job,{type:'validate',key,text});
  return workers[0];
}
fixture(f => {
  const w = launch(f);
  w.reply();
  assert(!f.check.consume('other',text));
  assert(f.check.consume(key,text));
  assert(!f.check.consume(key,text));
});
fixture(f => {
  launch(f).reply();
  assert(!f.check.consume(key, 'y' + text.slice(1)));
  assert(!f.check.consume(key,text));
});
fixture(({check,clock,workers}) => {
  check.schedule(key,text,text.length);clock.advance(99);
  assert(!check.consume(key,text));clock.advance(30000);
  assert.equal(workers.length,0);
});
fixture(f => {launch(f);assert(!f.check.consume(key,text));});
fixture(f => {launch(f);f.clock.advance(4000);assert(!f.check.consume(key,text));});
fixture(f => {launch(f).reply();f.clock.advance(30000);assert(!f.check.consume(key,text));});
fixture(f => {
  const old = launch(f).onmessage;
  f.check.schedule(key,text,text.length);f.clock.advance(101);
  old({data:{type:'validated',key,ok:true}});
  assert(!f.check.consume(key,text));
});
fixture(f => {
  const old = launch(f).onmessage;
  f.check.schedule('b',text,text.length);f.clock.advance(101);
  f.check.discard(key);
  old({data:{type:'validated',key,ok:true}});
  f.workers[1].reply();assert(f.check.consume('b',text));
});
for (const bad of [{key:'x'},{type:'x'},{ok:false},{ok:'true'}])
  fixture(f => { launch(f).reply(bad);assert(!f.check.consume(key,text)); });
for (const at of ['before','delayed','during','ready']) fixture(f => {
  const abort = new AbortController();
  if(at === 'before') abort.abort();
  f.check.schedule(key,text,text.length,abort.signal);
  if(at === 'during' || at === 'ready') f.clock.advance(101);
  if(at === 'ready') f.workers[0].reply();
  abort.abort();
  assert(!f.check.consume(key,text));
});
for (const bad of [0,1,524287,-1,NaN,4194305,1.1]) fixture(f=>{
  f.check.schedule(key,text,bad);
  f.clock.advance(101);
  assert.equal(f.workers.length,0);
  assert(!f.check.consume(key,text));
});
fixture(f => {launch(f).onmessageerror({});assert(!f.check.consume(key,text));});
fixture(f => {launch(f).onerror({});assert(!f.check.consume(key,text));});
for (const spawn of [
  ()=>{ throw Error('not available'); },
  ()=>new class extends Worker { postMessage(){throw Error('post failed');} }()
]) fixture(f => {
  f.check.schedule(key,text,text.length); f.clock.advance(101);
  assert(!f.check.consume(key,text));
},spawn);
fixture(f=>{launch(f).reply();f.check.discard();assert(!f.check.consume(key,text));});
// Optional eager validation does not relax ownership or validation.
const eager = {eager:true};
fixture(({check,workers,clock}) => {
  check.schedule(key,text,text.length,undefined,eager);
  clock.advance(0);
  assert.equal(workers.length,1);
  workers[0].reply();
  assert(!check.consume('stale',text));
  assert(check.consume(key,text));
  assert(!check.consume(key,text));
});
fixture(({check,workers,clock}) => {
  check.schedule(key,text,text.length,undefined,eager);
  clock.advance(0);
  workers[0].reply();
  assert(!check.consume(key,'z'+text.slice(1)));
});
fixture(({check,workers,clock}) => {
  const controller = new AbortController();
  check.schedule(key,text,text.length,controller.signal,eager);
  clock.advance(0);
  const late = workers[0].onmessage;
  controller.abort();
  late({data:{type:'validated',key,ok:true}});
  assert(!check.consume(key,text));
  check.schedule(key,text,text.length,controller.signal,eager);
  clock.advance(0);
  assert.equal(workers.length,1);
});
fixture(({check,clock,workers}) => {
  check.schedule(key,text,text.length,undefined,eager);
  clock.advance(0);
  const stale = workers[0].onmessage;
  check.schedule('next',text,text.length);
  stale({data:{type:'validated',key,ok:true}});
  assert.equal(workers.length,1);
  clock.advance(100);
  workers[1].reply();
  assert(check.consume('next',text));
});
fixture(({check,workers,clock}) => {
  check.schedule(key,text,100,undefined,eager);assert.equal(workers.length,0);
  check.schedule(key,text,text.length,undefined,eager);clock.advance(4000);
  assert(!check.consume(key,text));
});
fixture(({check,clock}) => {
  check.schedule(key,text,text.length,undefined,eager);
  clock.advance(0);
  assert(!check.consume(key,text));
},()=>{throw Error('worker unavailable');});
for (const options of [undefined, eager]) {
  const controller = new AbortController();
  fixture(({check,workers,clock}) => {
    check.schedule(key,text,text.length,controller.signal,options);
    clock.advance(100);
    assert.equal(workers.length,1);
    assert.equal(workers[0].job,undefined);
    assert(!check.consume(key,text));
  }, () => { controller.abort(); return new Worker(); });
}
fixture(({check,workers,clock}) => {
  check.schedule(key,text,text.length,undefined,{eager:1});
  clock.advance(99);
  assert.equal(workers.length,0);
  check.discard(key);
});
fixture(({check,workers,clock}) => {
  check.schedule(key,text,text.length,undefined,eager);
  assert.equal(workers.length,0);
  assert(!check.consume(key,text));
  clock.advance(0);
  assert.equal(workers.length,0);
});
fixture(({check,workers,clock}) => {
  check.schedule(key,text,text.length,undefined,eager);
  check.schedule('last',text,text.length,undefined,eager);
  clock.advance(0);
  assert.equal(workers.length,1);
  assert.equal(workers[0].job.key,'last');
  check.discard();
});
// Optional warm-up is bounded and does not receive any text before schedule.
fixture(({check,workers,clock}) => {
  const signal = new AbortController().signal;
  check.prepare(key,signal);
  assert.equal(workers.length,1);
  assert.equal(workers[0].job,undefined);
  clock.advance(3999);
  check.schedule(key,text,text.length,signal,eager);
  assert.deepEqual(workers[0].job,{type:'validate',key,text});
  clock.advance(3999);
  workers[0].reply();
  assert(check.consume(key,text));
});
fixture(({check,workers,clock}) => {
  check.prepare(key);
  clock.advance(4000);
  assert.equal(workers[0].stopped,1);
  check.schedule(key,text,text.length,undefined,eager);
  assert.equal(workers.length,1);
  clock.advance(0);
  workers[1].reply();
  assert(check.consume(key,text));
});
fixture(({check,workers}) => {
  check.prepare(null);
  const a=new AbortController();
  a.abort();
  check.prepare(key,a.signal);
  assert.equal(workers.length,0);
});
for (const mode of ['abort','error','messageerror','discard','consume','mismatch','bounds']) {
  fixture(({check,workers}) => {
    const a=new AbortController();
    check.prepare(key,a.signal);
    const w=workers[0];
    if(mode==='abort') a.abort();
    if(mode==='discard') check.discard();
    if(mode==='error') w.onerror({});
    if(mode==='messageerror') w.onmessageerror();
    if(mode==='consume') assert(!check.consume(key,undefined));
    if(mode==='bounds') check.schedule(key,text,4194305,a.signal,eager);
    if(mode==='mismatch') {
      assert(!check.consume('other',text));
      check.discard(key);
    }
    assert(!check.consume(key,text));
    assert.equal(w.job,undefined);
    assert.equal(w.stopped,1);
  });
}
for(const mode of ['key','signal','default','again']){
  fixture(({check,workers,clock})=>{
    const a=new AbortController(),b=new AbortController();
    check.prepare(key,a.signal);
    const stale=workers[0].onerror;
    const next=mode==='key'?'next':key;
    if(mode==='again') check.prepare(key,a.signal);
    check.schedule(next,text,text.length,mode==='signal'?b.signal:a.signal,mode==='default'?undefined:eager);
    assert.equal(workers[0].stopped,1);
    assert.equal(workers[0].job,undefined);
    stale({});
    if(mode==='default') {
      clock.advance(99);
      assert.equal(workers.length,1);
    }
    clock.advance(1);
    workers[1].reply();
    assert(check.consume(next,text));
  });
}
fixture(({check})=>{check.prepare(key);},()=>{throw Error('no Worker');});
fixture(({check,workers})=>{
  check.prepare(key);
  check.schedule(key,text,text.length,undefined,eager);
  workers[0].reply();
  assert(!check.consume(key,text+'x'));
});
fixture(({check})=>{
  check.prepare(key);
  check.schedule(key,text,text.length,undefined,eager);
  assert(!check.consume(key,text));
},()=>Object.assign(new Worker(),{postMessage(){throw Error('post failed');}}));
{
  const a=new AbortController();
  fixture(({check,workers})=>{
    check.prepare(key,a.signal);
    assert.equal(workers[0].job,undefined);
  },()=>{a.abort();return new Worker();});
}
fixture(({check,workers,clock})=>{
  check.prepare(key);
  check.schedule(key,text,text.length,undefined,eager);
  const stale=workers[0].onmessage;
  check.prepare('next');
  check.schedule('next',text,text.length,undefined,eager);
  stale({data:{type:'validated',key,ok:true}});
  assert(!check.consume(key,text));
  workers[1].reply();
  clock.advance(30000);
  assert(!check.consume('next',text));
});
console.log('PASS',checks,'worker lifecycle, exact-text and token cases');
