// Node >=22. Synthetic inputs only; no dependencies, subprocesses or file writes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const help = `Usage: node tests/bgi-bench.mjs [options]
  --baseline FILE  A trusted module (default ../lib/bgi-blocks.mjs, relative to this tool)
  --candidate FILE B trusted module (same default); explicit paths are relative to cwd
  --quick          2 pairs, 16 calls/batch, 1 warmup; smoke test, not evidence
  --pairs N        even number of AB/BA pairs, 2..30 (default 6)
  --batch N        independent calls per timed batch, 1..4096 (default 256)
  --warmup N       untimed batches per side/case, 1..10 (default 2)
  --filter TEXT    time case names containing TEXT; full preflight still runs
  --self-test      validate both modules and reject intentional mutants; no benchmark
  --json           one JSON document on stdout, including all raw samples
  --raw            append raw TSV samples to the human report
  --help           show this help
Ratio = A elapsed / B elapsed; >1 means B is faster. No pass/fail speed threshold.
Compilation, VM allocation and exhaustive result checks are OUTSIDE timed batches.`;

function options(args) {
  const out = { pairs: 6, batch: 256, warmup: 2, filter: '' };
  if (args.includes('--quick')) Object.assign(out, { pairs: 2, batch: 16, warmup: 1 });
  const flags = new Set(['quick', 'self-test', 'json', 'raw', 'help']);
  const values = new Set(['baseline', 'candidate', 'pairs', 'batch', 'warmup', 'filter']);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i].slice(2);
    assert(args[i].startsWith('--') && !seen.has(key), 'Unknown or duplicate option');
    seen.add(key);
    if (flags.has(key)) out[key] = true;
    else {
      assert(values.has(key) && args[i + 1] && !args[i + 1].startsWith('--'), 'Missing/unknown option');
      out[key] = args[++i];
    }
  }
  for (const [key, max] of [['pairs', 30], ['batch', 4096], ['warmup', 10]]) {
    out[key] = Number(out[key]);
    assert(Number.isInteger(out[key]) && out[key] >= 1 && out[key] <= max, `Invalid --${key}`);
  }
  assert(out.pairs >= 2 && out.pairs % 2 === 0, '--pairs must be even and >=2');
  assert(!(out.json && out.raw), '--json already contains raw samples');
  return out;
}

const arithmetic = Object.freeze({
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b,
  div: (a, b) => b !== 0 ? a / b : 0, mod: (a, b) => b !== 0 ? a % b : 0,
  eq: (a, b) => +(a === b), neq: (a, b) => +(a !== b),
  lt: (a, b) => +(a < b), leq: (a, b) => +(a <= b),
  gt: (a, b) => +(a > b), geq: (a, b) => +(a >= b),
  bool_and: (a, b) => a && b ? 1 : 0, bool_or: (a, b) => a || b ? 1 : 0,
  bool_zero: a => +(a === 0)
});
const opNames = Object.keys(arithmetic);
function accepted(e) {
  const fields = Object.keys(e).length;
  if (['d', 'bo'].includes(e.t)) return fields === 2 && Number.isFinite(e.v);
  if (['s', 'o'].includes(e.t)) return fields === 2 && typeof e.v === 'string';
  if (['lb', 'dbg', 'line'].includes(e.t)) return fields === 1;
  return e.t === 'ar' && fields === 2 && Object.hasOwn(arithmetic, e.op);
}

// Independent pop/push interpreter: never reads either module's compiled plan.
function reference(f, state = f.initial, budget = f.budget, until = f.until) {
  const stack = state.stack.slice();
  let ip = state.ip;
  const end = Math.min(f.insns.length, ip + budget);
  while (ip < end) {
    const e = f.insns[ip], span = f.spans[ip];
    if ((span && span[0] + span[1] > until) || !accepted(e) || f.barrier(f.insns, ip)) break;
    switch (e.t) {
      case 'd': case 's': case 'o': stack.push(e.v); break;
      case 'bo': stack.push(state.localBase + e.v); break;
      case 'lb': stack.push(state.localBase); break;
      case 'dbg': stack.pop(); break;
      case 'line': stack.pop(); stack.pop(); break;
      case 'ar': {
        let b = stack.pop(), a = stack.pop();
        if (typeof a !== 'number') a = 0;
        if (typeof b !== 'number') b = 0;
        stack.push(arithmetic[e.op](a, b));
        break;
      }
    }
    ip++;
  }
  return { ip, stack, localBase: state.localBase, steps: ip - state.ip };
}

function fixture(name, input, stack = [], budget = input.length, until, barrierIP = -1) {
  const insns = Object.freeze(input.map(e => Object.freeze({ ...e })));
  let length = 0;
  const spans = Object.freeze(insns.map((e, i) => {
    if (e.t === 'lbl') return null;
    const span = Object.freeze([length, 2 + i % 5]);
    length += span[1];
    return span;
  }));
  return {
    name, insns, spans, length, budget, until: until ?? length,
    barrier: (_insns, ip) => ip === barrierIP,
    initial: { ip: 0, localBase: 13, stack: Object.freeze(stack.slice()) }
  };
}

function workloads() {
  const result = [];
  for (const [size, n] of [['short', 12], ['long', 512]]) {
    for (const pattern of ['mixed', 'grow', 'drain']) {
      const input = Array.from({ length: n }, (_, i) => {
        if (pattern === 'grow') return { t: 'd', v: (i * 17 % 43) - 21 };
        if (pattern === 'drain') return { t: i % 3 ? 'dbg' : 'line' };
        switch (i % 8) {
          case 0: return { t: 'd', v: i % 16 ? -0 : i + 1 };
          case 1: return { t: 'bo', v: -3 };
          case 2: return { t: 'ar', op: opNames[Math.floor(i / 8) % opNames.length] };
          case 3: return { t: 's', v: 'synthetic' };
          case 4: return { t: 'ar', op: 'bool_zero' };
          case 5: return { t: 'lb' };
          case 6: return { t: 'line' };
          default: return { t: 'dbg' };
        }
      });
      for (const depth of ['empty', 'nonempty']) {
        // Only the drain test needs a long initial stack.
        const cells = pattern === 'drain' ? Math.ceil(n * 4 / 3) + 1 : 5;
        const stack = depth === 'empty' ? [] : Array.from({ length: cells }, (_, i) => i % 7 ? i - 23 : 'seed');
        for (const mode of ['full', 'small']) {
          result.push(fixture(`${size}/${pattern}/${depth}/${mode}`, input, stack, mode === 'small' ? 3 : n));
        }
      }
    }
  }
  return result;
}

function guards() {
  const arithmeticCases = opNames.map(op => fixture(`operator/${op}`, [{ t: 'ar', op }], [NaN, -0]));
  const input = [{ t: 'd', v: 5 }, { t: 'd', v: 0 }, { t: 'ar', op: 'div' }, { t: 'dbg' }];
  return [
    ...arithmeticCases,
    fixture('zero-budget', input, [7], 0),
    fixture('inside-byte-boundary', input, [], 4, 3),
    fixture('exact-byte-boundary', input, [], 4, 5),
    fixture('no-readable-bytes', input, [], 4, 0),
    fixture('explicit-barrier', input, [3], 4, undefined, 2),
    fixture('modifier', [{ t: 'd', v: 1 }, { t: 'd', v: 2, extra: false }]),
    fixture('label', [{ t: 'lbl' }, ...input]),
    fixture('host-boundary', [{ t: 'd', v: 3 }, { t: 'synthetic_hook' }, ...input]),
    fixture('empty-program', []),
    fixture('negative-zero', [{ t: 'd', v: -0 }]),
    fixture('overflow', [{ t: 'd', v: Number.MAX_VALUE }, { t: 'd', v: 2 }, { t: 'ar', op: 'mul' }]),
    fixture('address-string', [{ t: 'o', v: 'synthetic-address' }, { t: 'ar', op: 'add' }], [Infinity]),
    fixture('underflow', [{ t: 'line' }, { t: 'dbg' }, { t: 'ar', op: 'sub' }]),
    fixture('tail-pop-four', Array.from({ length: 4 }, () => ({ t: 'dbg' })), [0, 1, 2, 3, 4, 5]),
    fixture('tail-truncate-five', Array.from({ length: 5 }, () => ({ t: 'dbg' })), [0, 1, 2, 3, 4, 5]),
    fixture('non-number', [{ t: 'ar', op: 'add' }], ['synthetic', 7]),
    fixture('sparse-stack', [{ t: 'ar', op: 'bool_zero' }], new Array(2))
  ];
}

function prepare(api, f) {
  for (const name of ['compileBlocks', 'compileBlocksJSON', 'matchesBlocks', 'runBlock']) {
    assert.equal(typeof api[name], 'function', `Missing API: ${name}`);
  }
  const plan = api.compileBlocks(f.insns, f.spans, f.length, f.barrier);
  assert(plan instanceof Uint32Array, `${f.name}: compilation rejected`);
  assert.equal(api.matchesBlocks(plan, f.insns, f.barrier), true, `${f.name}: rebind rejected`);
  const jsonPlan = api.compileBlocksJSON(f.insns, JSON.stringify(f.spans), f.length, f.barrier);
  assert.deepEqual(jsonPlan, plan, `${f.name}: JSON/array plans differ`);
  return plan;
}

function makeVM(f, state = f.initial) {
  return { ip: state.ip, localBase: state.localBase, stack: state.stack.slice(), insns: f.insns };
}

function check(f, vm, identity, actualSteps, expected) {
  assert.equal(actualSteps, expected.steps, `${f.name}: returned steps`);
  assert.equal(vm.ip, expected.ip, `${f.name}: IP`);
  assert.equal(vm.localBase, expected.localBase, `${f.name}: local base`);
  assert.equal(vm.insns, f.insns, `${f.name}: instruction identity`);
  assert.equal(vm.stack, identity, `${f.name}: stack identity`);
  // Strict deep equality distinguishes NaN, -0 and array holes. No hashes/sums.
  assert.deepEqual(vm.stack, expected.stack, `${f.name}: stack values`);
}

function preflight(api, fixtures) {
  for (const f of fixtures) {
    const plan = prepare(api, f);
    for (const budget of new Set([0, 1, 3, f.budget, f.insns.length + 2])) {
      const vm = makeVM(f), identity = vm.stack;
      const expected = reference(f, f.initial, budget);
      check(f, vm, identity, api.runBlock(plan, vm, budget, f.until), expected);
    }
    // Check every published intermediate state, then resume on the same array.
    const vm = makeVM(f), identity = vm.stack;
    for (let count = 0; count <= f.insns.length; count++) {
      const expected = reference(f, vm, 1);
      const steps = api.runBlock(plan, vm, 1, f.until);
      check(f, vm, identity, steps, expected);
      if (!steps) break;
    }
  }
}

function rejectMutants(installed, fixtures) {
  const mutations = {
    'wrong-return': (api, plan, vm, budget, until) => api.runBlock(plan, vm, budget, until) + 1,
    'wrong-ip': (api, plan, vm, budget, until) => {
      const n = api.runBlock(plan, vm, budget, until); vm.ip++; return n;
    },
    'wrong-stack': (api, plan, vm, budget, until) => {
      const n = api.runBlock(plan, vm, budget, until); vm.stack.push(123); return n;
    },
    'replaced-array': (api, plan, vm, budget, until) => {
      const n = api.runBlock(plan, vm, budget, until); vm.stack = vm.stack.slice(); return n;
    },
    'lost-negative-zero': (api, plan, vm, budget, until) => {
      const n = api.runBlock(plan, vm, budget, until);
      for (let i = 0; i < vm.stack.length; i++) if (Object.is(vm.stack[i], -0)) vm.stack[i] = 0;
      return n;
    }
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    assert.throws(() => preflight({ ...installed, runBlock: (...args) => mutate(installed, ...args) }, fixtures),
      { name: 'AssertionError' }, `Accepted mutant: ${name}`);
  }
  // A bad middle call must not disappear behind a later correct call or a checksum.
  const f = fixtures.find(f => f.name === 'negative-zero');
  const p = pool(f, 3), plan = prepare(installed, f);
  let calls = 0;
  const badMiddle = { ...installed, runBlock: (...args) => {
    const n = installed.runBlock(...args);
    if (++calls === 2) args[1].stack[0] = 0;
    return n;
  } };
  execute(badMiddle, plan, f, p);
  assert.throws(() => verifyPool(f, p, reference(f)), { name: 'AssertionError' }, 'Accepted bad middle call');
  return [...Object.keys(mutations), 'wrong-middle-call'];
}

function pool(f, count) {
  const vms = Array.from({ length: count }, () => makeVM(f));
  return { vms, identities: vms.map(vm => vm.stack), steps: new Array(count).fill(0) };
}
function execute(api, plan, f, p) {
  for (let i = 0; i < p.vms.length; i++) p.steps[i] = api.runBlock(plan, p.vms[i], f.budget, f.until);
}
function timed(api, plan, f, p) {
  const start = performance.now();
  execute(api, plan, f, p);
  return performance.now() - start;
}
function verifyPool(f, p, expected) {
  for (let i = 0; i < p.vms.length; i++) check(f, p.vms[i], p.identities[i], p.steps[i], expected);
}

const geoMean = values => Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
function quantile(values, q) {
  const sorted = values.slice().sort((a, b) => a - b);
  const index = (sorted.length - 1) * q, low = Math.floor(index), weight = index - low;
  return sorted[low] * (1 - weight) + sorted[Math.ceil(index)] * weight;
}
function summarize(rows) {
  const ratios = rows.map(r => r.ratioAoverB);
  return {
    pairs: rows.length, geometricMeanRatioAoverB: geoMean(ratios),
    medianRatioAoverB: quantile(ratios, 0.5), p10RatioAoverB: quantile(ratios, 0.1),
    p90RatioAoverB: quantile(ratios, 0.9), fractionBFaster: ratios.filter(x => x > 1).length / ratios.length,
    medianAms: quantile(rows.map(r => r.Ams), 0.5), medianBms: quantile(rows.map(r => r.Bms), 0.5),
    minBatchMs: Math.min(...rows.flatMap(r => [r.Ams, r.Bms]))
  };
}

async function load(file) {
  const url = file ? pathToFileURL(resolve(file)) : new URL('../lib/bgi-blocks.mjs', import.meta.url);
  const before = await readFile(url);
  const api = await import(url.href);
  return { api, url, digest: createHash('sha256').update(before).digest('hex') };
}

async function main() {
  const o = options(process.argv.slice(2));
  if (o.help) { console.log(help); return; }
  assert(Number(process.versions.node.split('.')[0]) >= 22, 'Node >=22 required');
  const A = await load(o.baseline), B = await load(o.candidate);
  if (A.api === B.api) assert.equal(A.digest, B.digest, 'Same module changed between imports');
  const cases = workloads(), all = [...guards(), ...cases];
  preflight(A.api, all);
  preflight(B.api, all);
  const rejectedMutants = rejectMutants(B.api, all);
  const report = {
    schema: 'synthetic-bgi-bench/v1', mode: o['self-test'] ? 'self-test' : 'benchmark',
    runtime: { node: process.versions.node, v8: process.versions.v8, platform: process.platform, arch: process.arch },
    toolSha256: createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex'),
    modules: { Asha256: A.digest, Bsha256: B.digest, sameSource: A.digest === B.digest },
    settings: { pairs: o.pairs, batch: o.batch, warmup: o.warmup, filter: o.filter, quick: !!o.quick },
    validation: { fixturesPerModule: all.length, rejectedMutants, everyTimedResultChecked: true },
    ratioDefinition: 'Ams/Bms; >1 means B faster', raw: [], cases: []
  };
  if (!o['self-test']) {
    const selected = cases.filter(f => f.name.includes(o.filter));
    assert(selected.length, 'Filter selected no timing cases');
    for (let caseIndex = 0; caseIndex < selected.length; caseIndex++) {
      const f = selected[caseIndex], expected = reference(f);
      assert(expected.steps > 0, 'Timed case must execute instructions');
      const plans = { A: prepare(A.api, f), B: prepare(B.api, f) };
      const apis = { A: A.api, B: B.api };
      for (let i = -o.warmup; i < o.pairs; i++) {
        const order = (i + caseIndex) % 2 === 0 ? ['A', 'B'] : ['B', 'A'];
        // Allocate BOTH sides first, then time adjacent batches, then validate BOTH.
        const pools = { A: null, B: null }, elapsed = {};
        for (const side of order) pools[side] = pool(f, o.batch);
        for (const side of order) elapsed[side] = timed(apis[side], plans[side], f, pools[side]);
        verifyPool(f, pools.A, expected);
        verifyPool(f, pools.B, expected);
        if (i < 0) continue;
        assert(elapsed.A > 0 && elapsed.B > 0, 'Timer resolution insufficient; increase --batch');
        report.raw.push({
          case: f.name, pair: i, order: order.join(''), calls: o.batch,
          instructionsPerCall: expected.steps, instructionsPerSide: expected.steps * o.batch,
          Ams: elapsed.A, Bms: elapsed.B, ratioAoverB: elapsed.A / elapsed.B,
          AnsPerInstruction: elapsed.A * 1e6 / (expected.steps * o.batch),
          BnsPerInstruction: elapsed.B * 1e6 / (expected.steps * o.batch)
        });
      }
      report.cases.push({ case: f.name, ...summarize(report.raw.filter(r => r.case === f.name)) });
    }
    report.overall = {
      equalWeightCaseGeometricMeanRatioAoverB: geoMean(report.cases.map(c => c.geometricMeanRatioAoverB)),
      fractionCasesBFaster: report.cases.filter(c => c.geometricMeanRatioAoverB > 1).length / report.cases.length,
      pairsWithSubMillisecondBatch: report.raw.filter(r => Math.min(r.Ams, r.Bms) < 1).length
    };
  }
  for (const module of [A, B]) {
    const after = createHash('sha256').update(await readFile(module.url)).digest('hex');
    assert.equal(after, module.digest, 'Module changed during run; discard this run and retry');
  }
  if (o.json) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log(`Validated ${all.length} fixtures/module; rejected ${rejectedMutants.length} intentional mutants.`);
  console.log(`Node ${report.runtime.node}; A ${A.digest}; B ${B.digest}`);
  if (o['self-test']) return;
  if (report.modules.sameSource) console.log('Same module contents on both sides; use this run to assess noise.');
  console.log('Case\tA/B geo\tB faster pairs\tmedian A ms\tmedian B ms');
  for (const c of report.cases) {
    console.log(`${c.case}\t${c.geometricMeanRatioAoverB.toFixed(3)}\t${(c.fractionBFaster * 100).toFixed(0)}%\t${c.medianAms.toFixed(4)}\t${c.medianBms.toFixed(4)}`);
  }
  console.log(`Equal-weight case geometric ratio: ${report.overall.equalWeightCaseGeometricMeanRatioAoverB.toFixed(3)}`);
  if (report.overall.pairsWithSubMillisecondBatch) console.log('Caution: sub-ms batches; use a larger --batch for comparisons.');
  console.log('Synthetic block-call costs only; no host/frame-rate/end-to-end claims. Use --json for full raw data.');
  if (o.raw) {
    console.log('case\tpair\torder\tcalls\tinstructionsPerSide\tAms\tBms\tA/B');
    for (const r of report.raw) console.log([r.case, r.pair, r.order, r.calls, r.instructionsPerSide, r.Ams, r.Bms, r.ratioAoverB].join('\t'));
  }
}

main().catch(error => {
  console.error(`BGI benchmark rejected: ${error.message}`);
  process.exitCode = 1;
});
