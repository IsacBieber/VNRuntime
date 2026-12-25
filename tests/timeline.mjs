import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sampleFrame } from '../lib/animation.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { Action } from '../lib/spec.mjs';
import { compileKAG } from '../lib/kag.mjs';
import { Timeline } from '../web/timeline.mjs';

const wasm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const source =
  '[image layer=1 storage=boat left=90 top=0][move layer=1 time=760 path="(265,0,255)"][wm]' +
  '[move layer=1 time=777 path="(-32768,32767,0)"][wm]' +
  '[move layer=1 time=1315 path="(32767,-32768,247)"][wm]' +
  '[backlay][image layer=base page=back storage=night][trans time=920][wt]' +
  '[backlay][image layer=base page=back storage=dawn][trans time=880][wt]' +
  '[wait time=380]结束[p]';
const m = fromWasm(wasm, compileKAG(source, { namespace: 'timeline' }));
m.event(Action.START);
const cases = [],
  report = { samples: 0, tests: [], clock: [] };
while (m.frame.phase === 'timer') {
  const f = m.frame;
  cases.push(f);
  let anchor = f;
  if (f.fx !== 'NONE') {
    for (let i = 0; i < f.duration; i++) {
      if (i) m.event(Action.TICK, 1);
      if (i % 131 === 0) anchor = m.frame;
      for (const initial of [f, anchor]) {
        const s = sampleFrame(initial, i - f.duration + initial.remain);
        assert.deepEqual(s.layers, m.frame.layers);
        assert.deepEqual(s.before, m.frame.before);
        assert.equal(s.mix, m.frame.mix);
        report.samples++;
      }
    }
    report.tests.push([f.fx, f.duration]);
  }
  m.event(Action.TICK, m.frame.remain);
}
assert.equal(m.frame.text, '结束');
assert.equal(cases.length, 6);

// Replay a fake monotonic display at multiple refresh rates. Cancelled tasks
// are deliberately executed late. No sleeping or browser scheduling involved.
class Clock {
  now = 0;
  id = 0;
  queue = new Map();
  performance = { now: () => this.now };
  setTimeout(fn, delay) {
    this.queue.set(++this.id, { fn, delay });
    return this.id;
  }
  requestAnimationFrame(fn) {
    return this.setTimeout(fn, 1);
  }
  cancelAnimationFrame(id) {
    this.queue.delete(id);
  }
  clearTimeout(id) {
    this.queue.delete(id);
  }
  first() {
    assert.equal(this.queue.size, 1);
    return [...this.queue.values()][0];
  }
  tick(ms) {
    const { fn } = this.first();
    this.queue.clear();
    this.now += ms;
    fn();
  }
}
for (const hz of [30, 60, 90, 120, 144]) {
  const c = new Clock(),
    line = new Timeline(c),
    calls = [];
  const frame = cases[3],
    finish = (...args) => calls.push(args);
  let drawn = 0;
  const draw = () => {
    drawn++;
  };
  line.schedule(frame, false, draw, finish);
  while (c.now < 250) c.tick(1000 / hz);
  const old = c.first().fn;
  line.stop();
  c.now += 60000;
  old();
  assert.equal(c.queue.size, 0);
  assert.equal(calls.length, 0);
  line.schedule(frame, false, draw, finish);
  while (c.queue.size) c.tick(1000 / hz);
  old();
  assert.deepEqual(calls, [['tick', 920]]);
  const elapsed = c.now - 60000;
  assert(elapsed >= 920 && elapsed <= 920 + 1000 / hz + 0.001);
  report.clock.push({ hz, drawn, elapsed: Math.round(elapsed), events: calls.length });
}
{
  const c = new Clock(),
    line = new Timeline(c),
    calls = [];
  const run = (f, fast = false) =>
    line.schedule(
      f,
      fast,
      () => {},
      (...a) => calls.push(a)
    );
  run(cases[5]);
  const stale = c.first().fn;
  c.now += 125;
  line.stop();
  c.now += 5000;
  run(cases[5]);
  assert.equal(c.first().delay, 255);
  c.tick(255);
  stale();
  run(cases[0]);
  const old = c.first().fn;
  run(cases[0], true);
  old();
  c.tick(40);
  run(cases[1]);
  c.tick(17000);
  old();
  assert.deepEqual(calls, [
    ['tick', 380],
    ['skip', 0],
    ['tick', 777]
  ]);
}
fs.writeFileSync('out/timeline.json', JSON.stringify(report, null, 2) + '\n');
console.log('Animation samples and refresh rates', report.samples, report.clock);
