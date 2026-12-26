import assert from 'node:assert/strict';
import { checkReferenceDepth as check } from '../lib/reference-depth.mjs';

// Independent model for small graphs. Check first-visit errors separately,
// then enumerate the lengths of every path, even through completed nodes.
function oracle(edges, nonempty, root, limit) {
  const active = new Set(), done = new Set();
  function visit(id, depth) {
    if (depth > limit) return 'depth';
    if (active.has(id)) return 'cycle';
    if (done.has(id)) return null;
    active.add(id);
    for (const child of edges[id] || []) {
      const error = visit(child, depth + 1);
      if (error) return error;
    }
    active.delete(id);
    done.add(id);
    return null;
  }
  const error = root === -1 ? null : visit(root, 0);
  if (error) return error;
  if (done.size !== edges.length) return 'unreachable';
  function height(id) {
    let value = nonempty[id] ? 1 : 0;
    for (const child of edges[id] || []) value = Math.max(value, 1 + height(child));
    return value;
  }
  return root !== -1 && height(root) > limit ? 'span' : null;
}

let count = 0;
const kinds = {};
function compare(rows, flags, root, limit) {
  const before = JSON.stringify([rows, [...flags]]);
  const expected = oracle(rows, flags, root, limit);
  const actual = check(rows, flags, root, limit);
  assert.equal(actual, expected, JSON.stringify({rows, flags, root, limit}));
  assert.equal(JSON.stringify([rows, [...flags]]), before);
  const key = actual || 'accepted';
  kinds[key] = (kinds[key] || 0) + 1;
  ++count;
}

// Every directed graph on up to three nodes including all possible leaf flags.
for (let n = 0; n <= 3; ++n) {
  for (let mask = 0; mask < 1 << (n * n); ++mask) {
    const rows = Array.from({length:n}, (_, i) => {
      const row = [];
      for (let j = 0; j < n; ++j) if (mask & (1 << (i * n + j))) row.push(j);
      return row.length ? Object.freeze(row) : null;
    });
    Object.freeze(rows);
    for (let bits = 0; bits < 1 << n; ++bits) {
      const flags = Uint8Array.from(rows, (_, i) => (bits >> i) & 1);
      for (let root = -1; root < n; ++root) {
        for (let limit = 0; limit <= n; ++limit) compare(rows, flags, root, limit);
      }
    }
  }
}

// A chain reached by one short path and then by a deeper path. Reuse the
// completed span even for repeated edges. Row order must not hide overflows.
const shared = [[1,1,3], [2], [], [4], [1]];
const scalar = new Uint8Array([1,1,1,1,1]);
for (let limit = 0; limit <= 6; ++limit) compare(shared, scalar, 0, limit);
assert.equal(check(shared, scalar, 0, 4), 'span');
assert.equal(check(shared, scalar, 0, 5), null);
shared[0].reverse();
assert.equal(check(shared, scalar, 0, 3), 'depth');
assert.equal(check(shared, scalar, 0, 4), 'span');

let seed = 8741;
function next(max) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * max);
}
for (let i = 0; i < 4096; ++i) {
  const n = next(9) + 1;
  const rows = Array.from({length:n}, (_, j) => {
    if (i % 2) return Array.from({length:next(5)}, () => next(n));
    if (j + 1 === n) return null;
    const row = [j + 1];
    if (next(2)) row.unshift(j + 1 + next(n - j - 1));
    return row;
  });
  const flags = Uint8Array.from(rows, r => r?.length ? 1 : next(2));
  compare(rows, flags, i % 2 ? next(n) : 0, next(n + 2));
}
assert.deepEqual(Object.keys(kinds).sort(), ['accepted','cycle','depth','span','unreachable']);
for (const value of [NaN, undefined, true, 0.25, -2, 1, '0']) {
  assert.equal(check([null], new Uint8Array(1), value, 3), 'index');
  assert.equal(check([[value]], new Uint8Array(1), 0, 3), 'index');
}
assert.equal(check([[-1]], new Uint8Array(1), 0, 3), 'index');
assert.throws(() => check([null], [], 0, 1), TypeError);
assert.throws(() => check([null], new Uint8Array(2), 0, 1), TypeError);
assert.throws(() => check([{}], new Uint8Array(1), 0, 1), TypeError);
for (const limit of [-1, NaN, 0.5, Infinity, '0', 2 ** 53]) {
  assert.throws(() => check([], new Uint8Array(), -1, limit), TypeError);
}

// No recursion, no allocation proportional to the numeric limit alone.
const depth = 100000;
const chain = Array.from({length:depth}, (_, i) => i + 1 < depth ? [i+1] : null);
const flags = new Uint8Array(depth);
assert.equal(check(chain, flags, 0, depth - 2), 'depth');
assert.equal(check(chain, flags, 0, depth - 1), null);
flags[depth - 1] = 1;
assert.equal(check(chain, flags, 0, depth - 1), 'span');
assert.equal(check(chain, flags, 0, Number.MAX_SAFE_INTEGER), null);
chain[depth - 1] = [0];
assert.equal(check(chain, flags, 0, depth), 'cycle');
console.log(JSON.stringify({comparisons:count, kinds, chain:depth}));
