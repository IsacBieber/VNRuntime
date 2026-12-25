import assert from 'node:assert/strict';
import { compileBlocks, matchesBlocks, runBlock } from '../lib/bgi.mjs';
function make(insns, barrier) {
  let length = 0;
  const spans = insns.map(e => e.t === 'lbl' ? null : [(length += 4) - 4, 4]);
  const plan = compileBlocks(insns, spans, length, barrier);
  assert(plan && plan.byteLength === (insns.length + 1) * 4);
  assert(matchesBlocks(plan, JSON.parse(JSON.stringify(insns)), barrier));
  return { plan, vm: { insns, stack: [], localBase: 20, ip: 0 }, length };
}
const d = v => ({ t:'d', v }), s = v => ({ t:'s', v });
const cases = {
  add:9, sub:5, mul:14, div:3.5, mod:1, eq:0, neq:1,
  lt:0, leq:0, gt:1, geq:1, bool_and:1, bool_or:1, bool_zero:0
};
for (const [op, expected] of Object.entries(cases)) {
  const { plan, vm, length } = make([d(7), d(2), { t:'ar', op }]);
  assert.equal(runBlock(plan, vm, 8, length), 3);
  assert.deepEqual(vm.stack, [expected], op);
  assert.equal(vm.ip, 3);
}
const set = [d(1), s('key'), {t:'line'}, {t:'o',v:'end'}, {t:'dbg'}, {t:'lb'}, {t:'bo',v:8},
  {t:'lbl',v:'end'}, d(1), {...d(1), modifier:false}, {t:'ar',op:'constructor'}, {t:'p',n:1}];
{
  const { plan, vm, length } = make(set);
  assert.equal(runBlock(plan, vm, 3, 3), 0);
  assert.equal(runBlock(plan, vm, 1, 8), 1);
  assert.equal(runBlock(plan, vm, 9, 9), 1);
  assert.deepEqual(vm.stack, [1,'key']);
  assert.equal(runBlock(plan, vm, 30, length), 5);
  assert.deepEqual(vm.stack, [20,28]);
  assert.equal(runBlock(plan, vm, 10, length), 0);
  vm.ip++;
  assert.equal(runBlock(plan, vm, 10, length), 1);
  assert.equal(runBlock(plan, vm, 10, length), 0);
  assert(!matchesBlocks(plan, set.slice(1)));
  assert(!matchesBlocks(plan, [{...d(1),disabled:false}, ...set.slice(1)]));
  assert(!matchesBlocks(plan, [...set.slice(0,7), {t:'end'}, ...set.slice(8)]));
}
{
  const { plan, vm, length } = make([s('a'),d(0),{t:'ar',op:'div'},{t:'dbg'},d(0)], (_,i)=>i===3);
  assert.equal(runBlock(plan, vm, 5, length),3);
  assert.deepEqual(vm.stack,[0]);
  assert.equal(runBlock(plan, vm, 3, length),0);
}
for(const bad of [null,[],[[4,4]],[[0,-1]],[[0,1.5]],[[0,4,1]],[[0,65537]],[null]])
  assert.equal(compileBlocks([d(0)],bad,4),null);
assert.equal(compileBlocks([{t:'lbl'}],[[0,4]],4), null);
assert.equal(compileBlocks([d(0)],[[0,4]],8), null);
assert.equal(compileBlocks([d(0)],[[0,4]],0x1000001), null);
assert.equal(compileBlocks([],[],0).length, 1);
console.log('PASS BGI host blocks, arithmetic, barriers, budgets and map validation');
