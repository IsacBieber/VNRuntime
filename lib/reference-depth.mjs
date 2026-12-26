// Each row contains the indices of referenced objects, or null for no edges.
// A nonempty value with only scalar fields still contributes one level.
// root === -1 denotes a scalar. The host validates fields and quotas first.
function checkReferenceDepth(edges, nonempty, root, limit) {
  if (!Array.isArray(edges) || !(nonempty instanceof Uint8Array) ||
      edges.length !== nonempty.length || edges.length >= 0xfffffffe ||
      !Number.isSafeInteger(limit) || limit < 0) {
    throw new TypeError('Invalid reference graph or depth limit');
  }
  const count = edges.length;
  if (root === -1) return count ? 'unreachable' : null;
  if (!Number.isInteger(root) || root < 0 || root >= count) return 'index';

  // Zero means unseen. A completed node stores one plus its longest span,
  // which is exactly its contribution to any parent, including a later path.
  const visiting = 0xffffffff;
  const span = new Uint32Array(count);
  const capacity = Math.min(count, limit + 1);
  const path = new Uint32Array(capacity);
  const cursor = new Uint32Array(capacity);
  const height = new Uint32Array(capacity);
  let depth = 0, reached = 0;
  path[0] = root;
  while (depth >= 0) {
    const id = path[depth], row = edges[id];
    if (span[id] === 0) {
      if (row !== null && !Array.isArray(row)) throw new TypeError('Invalid reference row');
      span[id] = visiting;
      cursor[depth] = 0;
      height[depth] = nonempty[id] ? 1 : 0;
      ++reached;
    }
    if (row !== null && cursor[depth] < row.length) {
      const child = row[cursor[depth]++];
      if (!Number.isInteger(child) || child < 0 || child >= count) return 'index';
      if (depth >= limit) return 'depth';
      const size = span[child];
      if (size === visiting) return 'cycle';
      if (size === 0) path[++depth] = child;
      else if (size > height[depth]) height[depth] = size;
    } else {
      const size = height[depth] + 1;
      span[id] = size;
      if (--depth >= 0 && size > height[depth]) height[depth] = size;
    }
  }
  if (reached !== count) return 'unreachable';
  return span[root] - 1 > limit ? 'span' : null;
}

export { checkReferenceDepth };
