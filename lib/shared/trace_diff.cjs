'use strict';

// Align event keys via a longest common subsequence. The caller decides what
// identifies an event. Matched rows can then be checked with typedDifference.
function alignTraceRows(baseline, resumed, key = value => value) {
  if (!Array.isArray(baseline) || !Array.isArray(resumed) || typeof key !== 'function') {
    throw new TypeError('Expected two event arrays and a key function');
  }
  function signature(row) {
    const id = key(row);
    if (id === undefined || (id !== null && !['boolean', 'string', 'number', 'bigint'].includes(typeof id))) {
      throw new TypeError('Supply a primitive event key');
    }
    return id;
  }
  const a = Array.from(baseline, signature), b = Array.from(resumed, signature);
  const matched = [], unmatched = [];
  // Hirschberg's algorithm needs just two rows of scores across all splits.
  const forward = new Uint32Array(b.length + 1), reverse = new Uint32Array(b.length + 1);

  function scores(out, i, count, j, width, step) {
    out.fill(0, 0, width + 1);
    for (let row = 0; row < count; row++, i += step) {
      let diagonal = 0;
      for (let col = 1, pos = j; col <= width; col++, pos += step) {
        const previous = out[col];
        out[col] = Object.is(a[i], b[pos]) ? diagonal + 1 : Math.max(previous, out[col - 1]);
        diagonal = previous;
      }
    }
  }

  function align(i, end, j, stop) {
    while (i < end && j < stop && Object.is(a[i], b[j])) matched.push([i++, j++]);
    let tail = 0;
    while (i < end && j < stop && Object.is(a[end - 1], b[stop - 1])) {
      end--; stop--; tail++;
    }
    const width = stop - j;
    if (end - i === 1) {
      for (let k = j; k < stop; k++) {
        if (Object.is(a[i], b[k])) { matched.push([i, k]); break; }
      }
    } else if (end > i && width > 0) {
      const mid = i + Math.floor((end - i) / 2);
      scores(forward, i, mid - i, j, width, 1);
      scores(reverse, end - 1, end - mid, stop - 1, width, -1);
      let split = 0, best = 0;
      for (let k = 0; k <= width; k++) {
        const length = forward[k] + reverse[width - k];
        if (length > best) { split = k; best = length; }
      }
      if (best) {
        align(i, mid, j, j + split);
        align(mid, end, j + split, stop);
      }
    }
    for (let k = 0; k < tail; k++) matched.push([end + k, stop + k]);
  }

  align(0, a.length, 0, b.length);
  let i = 0, j = 0;
  function collect(x, y) {
    while (i < x) unmatched.push({ side: 'baseline', index: i++ });
    while (j < y) unmatched.push({ side: 'resumed', index: j++ });
  }
  for (const [x,y] of matched) {
    collect(x, y);
    i++; j++;
  }
  collect(a.length, b.length);
  return { matched, unmatched };
}

module.exports = { alignTraceRows };
