'use strict';

// Compare two in-memory snapshots without running their serializer or any getters.
// Preserve data types across Node VM contexts. Plain objects have unordered keys.
const { types } = require('node:util');

function kind(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'function' || type === 'symbol') throw new TypeError('Unsupported state value: ' + type);
  if (type !== 'object') return type;
  if (types.isProxy(value)) throw new TypeError('Unsupported proxy');
  if (Array.isArray(value)) return 'array';
  if (types.isMap(value)) return 'map';
  if (types.isSet(value)) return 'set';
  const proto = Object.getPrototypeOf(value);
  if (proto === null) return 'dictionary';
  if (Object.getPrototypeOf(proto) === null &&
      Object.getOwnPropertyDescriptor(proto, 'constructor')?.value?.name === 'Object') return 'object';
  throw new TypeError('Unsupported state object');
}

function preview(value) {
  if (typeof value === 'string') return JSON.stringify(value.slice(0, 96)) + (value.length > 96 ? '…' : '');
  if (Object.is(value, -0)) return '-0';
  return String(value) + (typeof value === 'bigint' ? 'n' : '');
}

function field(at, key, array) {
  if (array && /^(0|[1-9]\d*)$/.test(key)) return at + '[' + key + ']';
  return at + (/^[A-Za-z_$][\w$]*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']');
}

function typedDifference(baseline, resumed) {
  // Keep only active ancestors. A failed unordered match leaves no stale pairs.
  const left = new WeakMap(), right = new WeakMap();

  function compare(a, b, at) {
    const type = kind(a), other = kind(b);
    if (type !== other) return { at, reason: 'type', baseline: type, resumed: other };
    if (a === null || typeof a !== 'object') {
      return Object.is(a, b) ? null : { at, reason: 'value', baseline: preview(a), resumed: preview(b) };
    }
    if (left.has(a) || right.has(b)) {
      return left.get(a) === b && right.get(b) === a ? null : { at, reason: 'cycle' };
    }
    left.set(a, b);
    right.set(b, a);
    try {
      if (type === 'set' || type === 'map') return collection(a, b, type, at);
      if (type === 'array' && a.length !== b.length) {
        return { at, reason: 'array-length', baseline: a.length, resumed: b.length };
      }
      const keys = new Set([...Reflect.ownKeys(a), ...Reflect.ownKeys(b)]);
      for (const key of keys) {
        if (typeof key === 'symbol') throw new TypeError('Unsupported symbol key at ' + at);
        const path = field(at, key, type === 'array');
        const x = Object.getOwnPropertyDescriptor(a, key), y = Object.getOwnPropertyDescriptor(b, key);
        if (!x || !y) return { at: path, reason: 'missing', missing: x ? 'resumed' : 'baseline' };
        if (!Object.hasOwn(x, 'value') || !Object.hasOwn(y, 'value')) {
          throw new TypeError('Accessor in snapshot at ' + path);
        }
        const diff = compare(x.value, y.value, path);
        if (diff) return diff;
      }
      return null;
    } finally {
      left.delete(a);
      right.delete(b);
    }
  }

  function collection(a, b, type, at) {
    const isMap = type === 'map', proto = isMap ? Map.prototype : Set.prototype;
    if (Reflect.ownKeys(a).length || Reflect.ownKeys(b).length) {
      throw new TypeError('Custom collection properties at ' + at);
    }
    const size = Object.getOwnPropertyDescriptor(proto, 'size').get;
    const count = size.call(a), restored = size.call(b);
    if (count !== restored) return { at, reason: type + '-size', baseline: count, resumed: restored };
    // Primitive keys have a unique direct match. Deeply equal object keys can
    // occur more than once, so match key AND value before consuming an entry.
    const objects = Array.from(proto.entries.call(b)).filter(([k]) => k !== null && typeof k === 'object');
    let index = 0;
    for (const [key, value] of proto.entries.call(a)) {
      const path = at + '<' + type + ':' + index++ + '>';
      if (key === null || typeof key !== 'object') {
        kind(key);
        if (!proto.has.call(b, key)) return { at: path, reason: type + '-key', baseline: preview(key) };
        if (isMap) {
          const diff = compare(value, proto.get.call(b, key), path + '.value');
          if (diff) return diff;
        }
      } else {
        const hit = objects.findIndex(([k, v]) =>
          !compare(key, k, path + '.key') && (!isMap || !compare(value, v, path + '.value')));
        if (hit < 0) return { at: path, reason: type + '-entry' };
        objects.splice(hit, 1);
      }
    }
    return null;
  }

  return compare(baseline, resumed, '$');
}

module.exports = { typedDifference };
