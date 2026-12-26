import assert from 'node:assert/strict';
import { compileBlocks, compileBlocksJSON, matchesBlocks, runBlock } from '../lib/bgi.mjs';
function make(insns, barrier) {
  let length = 0;
  const spans = insns.map(e => e.t === 'lbl' ? null : [(length += 4) - 4, 4]);
  const plan = compileBlocks(insns, spans, length, barrier);
  assert.deepEqual(compileBlocksJSON(insns, JSON.stringify(spans), length, barrier), plan);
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
// Truncation, surplus characters and malformed row boundaries must never
// produce a usable instruction layout, even on otherwise plausible JSON.
const compact = [[0,1],null,[1,65536],[65537,4]];
const example = [d(1), {t:'lbl'}, {t:'line'}, d(2)];
const encoded = JSON.stringify(compact);
const ref = compileBlocks(example,compact,65541);
assert.deepEqual(compileBlocksJSON(example,encoded,65541), ref);
for (let i=0; i<encoded.length; i++)
  assert.equal(compileBlocksJSON(example,encoded.slice(0,i),65541), null);
for (const bad of [encoded+']', encoded+' ', encoded.replace('null','Null'), encoded.replace('null','[1,0]'),
  encoded.replace('1,65536','2,65536'), encoded.replace('65537','65536'), encoded.replace('65536','65537'),
  encoded.replace('0,1','00,1'), encoded.replace('1,65536','01,65536'), encoded.replace('0,1','0,01'),
  encoded.replace('0,1','0,0'), encoded.replace('0,1','-0,1'), encoded.replace('0,1','0,1e0'),
  encoded.replace('0,1','0,1.0'), encoded.replace('65537','65537'.repeat(100)), 0, {}, [], null])
  assert.equal(compileBlocksJSON(example,bad,65541),null);
assert.equal(compileBlocksJSON([d(0)],'[[0,65537]]',65537),null);
assert.equal(compileBlocksJSON([d(0)],'[[0,0]]',0),null);
assert.equal(compileBlocksJSON([null],'[null]',0),null);
assert.equal(compileBlocksJSON(example,encoded,65542),null);
assert.equal(compileBlocksJSON(example,encoded,0x1000001),null);
assert.equal(compileBlocksJSON([], '[]', 0).length,1);
assert.equal(compileBlocksJSON([], '[ ]', 0),null);
const maxRows = Array.from({length:256},(_,i)=>[i*65536,65536]);
const maxCode = maxRows.map((_,i)=>d(i));
const stop = (_,ip)=>ip===201;
assert.deepEqual(compileBlocksJSON(maxCode,JSON.stringify(maxRows),0x1000000,stop),
                 compileBlocks(maxCode,maxRows,0x1000000,stop));
// A pause must expose the exact original array with every discarded cell
// removed. Cover both the small pop path and a large suffix truncation.
for (const depth of [0, 1, 2, 4, 5, 8, 33, 512]) {
  for (const consume of [0, 1, 2, 4, 5, 8, 33, 512]) {
    const code = Array.from({length:consume}, () => ({t:'dbg'}));
    code.push(s('token'), {t:'line'}, d(42), d(2), {t:'ar', op:'div'}, {t:'c'});
    const {plan, vm, length} = make(code);
    const original = vm.stack;
    for (let i=0; i<depth; i++) original.push(i%2 ? 'value' : i);
    const prefix = original.slice(0, Math.max(depth-consume, 0));
    assert.equal(runBlock(plan,vm,consume,length),consume);
    assert.equal(vm.stack,original);
    assert.deepEqual(original,prefix);
    assert.equal(Object.hasOwn(original,prefix.length),false);
    assert.equal(runBlock(plan,vm,7,4*(consume+2)),2);
    prefix.pop();
    assert.deepEqual(original,prefix);
    // The resumed arithmetic must never consume a stale value from above top.
    assert.equal(runBlock(plan,vm,7,length),3);
    assert.deepEqual(original,[...prefix,21]);
    assert.equal(vm.ip,consume+5);
    assert.equal(runBlock(plan,vm,2,length),0);
    assert.equal(vm.stack,original);
  }
}
{
  const {plan,vm,length}=make([s('a'),s('b'),{t:'line'},{t:'ar',op:'eq'},
                                {t:'dbg'},{t:'ar',op:'sub'},d(-0),{t:'ar',op:'mul'}]);
  assert.equal(runBlock(plan,vm,8,length),8);
  assert.deepEqual(vm.stack,[-0]);
}
console.log('PASS BGI host blocks, arithmetic, barriers, budgets and map validation');
