// VNRuntime BGI stack backend for hosts that must retain the original program
// counter, callbacks and save format. Input is trusted, immutable JSON verified
// by the host. One 32-bit word per IP, with a final offset sentinel. A plan
// never retains instructions, strings, a VM or its stack.
const OFFSET = 0x1ffffff;
const PUSH = 1, BASE = 2, RELATIVE = 3, DROP = 4, LINE = 5;
const operators = Object.freeze({
  add: 6, sub: 7, mul: 8, div: 9, mod: 10, eq: 11, neq: 12,
  lt: 13, leq: 14, gt: 15, geq: 16, bool_and: 17, bool_or: 18, bool_zero: 19
});

function classify(e) {
  // Any modifier (including a false/unknown one) forces ordinary host dispatch.
  // Inputs are records from JSON.parse, with enumerable data fields only.
  const t = e.t;
  switch (t) {
    case 'd': case 'o': case 's': case 'bo':
      if ((t === 's' || t === 'o') ? typeof e.v !== 'string' : !Number.isFinite(e.v)) return 0;
      if (Object.keys(e).length !== 2) return 0;
      return t === 'bo' ? RELATIVE : PUSH;
    case 'lb': case 'dbg': case 'line':
      if (Object.keys(e).length !== 1) return 0;
      return t === 'lb' ? BASE : t === 'dbg' ? DROP : LINE;
    case 'ar':
      return typeof e.op === 'string' && Object.prototype.hasOwnProperty.call(operators, e.op)
        && Object.keys(e).length === 2 ? operators[e.op] : 0;
    default: return 0;
  }
}

function compileBlocks(insns, spans, length, barrier) {
  if (!Array.isArray(insns) || !Array.isArray(spans) || spans.length !== insns.length ||
      !Number.isInteger(length) || length < 0 || length > 0x1000000) return null;
  const plan = new Uint32Array(insns.length + 1);
  let cursor = 0;
  for (let i = 0; i < insns.length; i++) {
    const e = insns[i], span = spans[i];
    if (!e || typeof e.t !== 'string') return null;
    if (e.t === 'lbl') {
      if (span !== null) return null;
      plan[i] = cursor;
      continue;
    }
    if (!Array.isArray(span) || span.length !== 2 || span[0] !== cursor ||
        !Number.isInteger(span[1]) || span[1] < 1 || span[1] > 65536 ||
        cursor + span[1] > length) return null;
    const op = barrier && barrier(insns, i) ? 0 : classify(e);
    plan[i] = (op << 25) | cursor;
    cursor += span[1];
  }
  if (cursor !== length) return null;
  plan[insns.length] = length;
  return plan;
}

// Optional fast path for the compact JSON form of the span array, after
// the host verified its source digest. Avoid an array and two numbers per IP.
// Only accept canonical decimal [offset,length] rows and null labels. Hosts
// can retry other serializations with JSON.parse and compileBlocks.
function compileBlocksJSON(insns, text, length, barrier) {
  if (!Array.isArray(insns) || typeof text !== 'string' || text.charCodeAt(0) !== 91 ||
      !Number.isInteger(length) || length < 0 || length > 0x1000000) return null;
  const plan = new Uint32Array(insns.length + 1);
  let pos = 1, cursor = 0;
  for (let i = 0; i < insns.length; ++i) {
    if (i && text.charCodeAt(pos++) !== 44) return null;
    const e = insns[i];
    if (!e || typeof e.t !== 'string') return null;
    if (e.t === 'lbl') {
      if (!text.startsWith('null', pos)) return null;
      pos += 4;
      plan[i] = cursor;
      continue;
    }
    if (text.charCodeAt(pos++) !== 91) return null;
    // Both delimiters must be present. charCodeAt returns NaN past the end.
    let code = text.charCodeAt(pos++);
    if (!(code >= 48 && code <= 57)) return null;
    let start = code - 48;
    while ((code = text.charCodeAt(pos++)) >= 48 && code <= 57) {
      if (!start) return null;
      start = start * 10 + code - 48;
      if (start > cursor) return null;
    }
    if (code !== 44 || start !== cursor) return null;
    code = text.charCodeAt(pos++);
    if (!(code >= 49 && code <= 57)) return null;
    let count = code - 48;
    while ((code = text.charCodeAt(pos++)) >= 48 && code <= 57) {
      count = count * 10 + code - 48;
      if (count > 65536) return null;
    }
    if (code !== 93 || cursor + count > length) return null;
    const op = barrier && barrier(insns, i) ? 0 : classify(e);
    plan[i] = (op << 25) | cursor;
    cursor += count;
  }
  if (cursor !== length || pos + 1 !== text.length || text.charCodeAt(pos) !== 93) return null;
  plan[insns.length] = cursor;
  return plan;
}

// The source digest binds both the map and the immutable script. Check the
// layout on rebind too, so even a host mixup can't turn a hook into a push.
function matchesBlocks(plan, insns, barrier) {
  if (plan.length !== insns.length + 1) return false;
  for (let i = 0; i < insns.length; i++) {
    const e = insns[i];
    if (!e || typeof e.t !== 'string' ||
        ((plan[i] & OFFSET) === (plan[i+1] & OFFSET)) !== (e.t === 'lbl') ||
        (plan[i] >>> 25) !== (barrier && barrier(insns,i) ? 0 : classify(e))) return false;
  }
  return true;
}

// No callbacks, allocations per operation or speculative read/branch effects.
// Values follow the host stack VM's Number semantics, including division by
// zero and two consumed cells for bool_zero. Count is in original instructions.
function runBlock(plan, vm, budget, until) {
  const start = vm.ip;
  const end = Math.min(plan.length - 1, start + budget);
  const stack = vm.stack, insns = vm.insns;
  // Only this loop observes the stack until the next host boundary. Reuse
  // cells above the logical top, including operands consumed by the same op.
  let ip = start, top = stack.length;
  while (ip < end && (plan[ip + 1] & OFFSET) <= until) {
    const op = plan[ip] >>> 25;
    if (!op) break;
    if (op === PUSH) stack[top++] = insns[ip].v;
    else if (op === DROP) { if (top) --top; }
    else if (op === LINE) { top = top > 2 ? top - 2 : 0; }
    else if (op === BASE) stack[top++] = vm.localBase;
    else if (op === RELATIVE) stack[top++] = vm.localBase + insns[ip].v;
    else {
      let b = top ? stack[--top] : 0, a = top ? stack[--top] : 0;
      if (typeof a !== 'number') a = 0;
      if (typeof b !== 'number') b = 0;
      switch (op) {
        case 6: stack[top++] = a+b; break;
        case 7: stack[top++] = a-b; break;
        case 8: stack[top++] = a*b; break;
        case 9: stack[top++] = b !== 0 ? a/b : 0; break;
        case 10: stack[top++] = b !== 0 ? a%b : 0; break;
        case 11: stack[top++] = +(a === b); break;
        case 12: stack[top++] = +(a !== b); break;
        case 13: stack[top++] = +(a < b); break;
        case 14: stack[top++] = +(a <= b); break;
        case 15: stack[top++] = +(a > b); break;
        case 16: stack[top++] = +(a >= b); break;
        case 17: stack[top++] = a && b ? 1 : 0; break;
        case 18: stack[top++] = a || b ? 1 : 0; break;
        case 19: stack[top++] = +(a === 0); break;
      }
    }
    ++ip;
  }
  // Publish the original array before returning, even at a budget or read
  // boundary. Small pops avoid repeated length writes on short blocks.
  if (stack.length - top > 4) stack.length = top;
  else {
    while (stack.length > top) stack.pop();
  }
  vm.ip = ip;
  return ip - start;
}

export { OFFSET, compileBlocks, compileBlocksJSON, matchesBlocks, runBlock };
