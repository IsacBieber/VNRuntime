// Input is the stack JSON used by the web VM. Only closed, type-checked
// command shapes are lowered. The VM's dynamic operations stay outside v1.
// Dynamic scripts can opt into host-preserving blocks instead of strict IR.
export { compileBlocks, compileBlocksJSON, matchesBlocks, runBlock } from './bgi-blocks.mjs';
import { Builder, integer, problem } from './ir.mjs';
import { Size as S, Op, Alu } from './spec.mjs';
const arithmetic = Object.freeze({
  add: Alu.ADD,
  sub: Alu.SUB,
  mul: Alu.MUL,
  div: Alu.DIV,
  mod: Alu.MOD,
  eq: Alu.EQ,
  neq: Alu.NE,
  lt: Alu.LT,
  leq: Alu.LE,
  gt: Alu.GT,
  geq: Alu.GE,
  bool_and: Alu.AND,
  bool_or: Alu.OR
});
const keys = {
  d: ['v'],
  s: ['v'],
  o: ['v'],
  bo: ['v'],
  mv: [],
  ar: ['op'],
  rv: [],
  wv: [],
  lbl: ['v'],
  jmp: [],
  jc: ['m'],
  c: [],
  p: ['n'],
  ret: [],
  f4: [],
  f9: []
};
function string(x, where) {
  if (typeof x !== 'string' || !x.length) problem(where, '需要非空字符串');
  return x;
}
function command(b, at, name, values, local) {
  const count = n => {
    if (values.length !== n) problem(at, name + ' 参数个数应为 ' + n);
  };
  const shape = (...pairs) => {
    for (const [k, value] of pairs)
      if (values[k] !== value)
        problem(at, name + ' 不支持第 ' + (k + 1) + ' 个参数的取值 ' + String(values[k]));
  };
  const ms = v => integer(v, 0, S.MAX_MS, at);
  const [a, c, d, e, f, g, h] = values;
  if (local.size && name !== '_SelectEx') problem(at, '局部菜单未消费');
  switch (name) {
    case '_DrawBG':
      count(8);
      shape([1, 0], [2, 0], [3, 0], [4, 0], [5, 100], [7, 0]);
      b.image(at, 0, string(a, at));
      if (ms(h)) b.emit(at, Op.TRANS, h);
      break;
    case '_PlayBGM':
      count(6);
      shape([0, 0], [2, 0], [3, 0], [5, 0]);
      b.sound(at, Op.BGM, string(c, at), f);
      break;
    case '_StopBGM':
      count(1);
      shape([0, 0]);
      b.sound(at, Op.BGM, '', 0, 400);
      break;
    case '_PlaySE':
      count(6);
      shape([0, 0], [3, 64], [4, 0], [5, 0]);
      b.sound(at, Op.SE, string(c, at), d);
      break;
    case '_PlayVoice':
      count(4);
      shape([2, 0], [3, 0]);
      b.sound(at, Op.VOICE, string(a, at), c);
      break;
    case '_Wait':
      count(2);
      shape([1, 0]);
      b.emit(at, Op.WAIT, ms(a));
      break;
    case '_SelectEx': {
      count(3);
      shape([1, 0]);
      integer(a, 1, S.OPTIONS, at);
      if (a !== local.size) problem(at, '选项数量与局部槽不一致');
      const target = Symbol('after selection');
      const opts = Array.from({ length: a }, (_, i) => ({ text: string(local.get(i * 4), at), target }));
      b.choice(at, d === 0 ? '' : d, opts);
      b.mark(at, target);
      local.clear();
      break;
    }
    // Explicit extensions for newly authored projects. Never treated as original opcodes.
    case 'VN_Image':
      count(5);
      b.image(at, a, c === 0 ? '' : string(c, at), d, e, f);
      break;
    case 'VN_Move':
    case 'VN_MoveGroup': {
      if (name === 'VN_Move') count(5);
      else if (values.length < 10 || values.length > 5 * S.LAYERS || values.length % 5)
        problem(at, 'VN_MoveGroup 需要 2 至 8 组 (layer, x, y, opacity, time)');
      const moves = [];
      for (let i = 0; i < values.length; i += 5) {
        const [layer, x, y, opacity, time] = values.slice(i, i + 5);
        moves.push({ layer, x, y, opacity, time });
      }
      b.moves(at, moves);
      break;
    }
    case 'VN_Call':
    case 'VN_Jump': {
      const opcode = name === 'VN_Call' ? Op.CALL : Op.JUMP;
      if (values.length === 1) b.jump(at, opcode, b.address(at, string(a, at)));
      else {
        count(2);
        b.jump(at, opcode, b.address(at, c === '' ? '' : string(c, at), string(a, at)));
      }
      break;
    }
    case 'VN_Return':
      count(0);
      b.emit(at, Op.RETURN);
      break;
    case 'VN_Host':
      count(3);
      b.emit(at, Op.CONST, integer(c, -2147483648, 2147483647, at));
      b.host(a, d, at);
      break;
    default:
      problem(at, '未支持 BGI 命令 ' + name);
  }
}
export function compileBGI(source, config = {}) {
  const b = new Builder(config.namespace || source?.id, config);
  lowerBGI(b, source, config.file || 'scene.json');
  return b.finish();
}
export function lowerBGI(b, source, file) {
  if (!source || !Array.isArray(source.insns) || !source.insns.length || source.insns.length > S.MAX_OPS)
    problem(file, '需要 insns 数组');
  const labels = new Map(),
    local = new Map(),
    stack = [];
  const addLabel = (name, i) => {
    string(name, file);
    integer(i, 0, source.insns.length - 1, file);
    if (!labels.has(i)) labels.set(i, new Set());
    labels.get(i).add(name);
  };
  for (const [name, i] of Object.entries(source.labels || {})) addLabel(name, i);
  source.insns.forEach((e, i) => {
    if (e?.t === 'lbl') addLabel(e.v, i);
  });
  let at = file;
  const pop = () => {
    if (!stack.length) problem(at, 'BGI 操作数不足');
    return stack.pop();
  };
  const num = x => {
    if (x.kind !== 'd') problem(at, '这里需要整数常量');
    return x.v;
  };
  const slot = () => integer(num(pop()), 0, S.VARS - 1, at);
  const target = () => {
    const x = pop();
    if (x.kind !== 'o') problem(at, '跳转需要 o 标签');
    return b.address(at, x.v);
  };
  const empty = () => {
    if (stack.length) problem(at, '不能跨语句保留 BGI 操作数');
  };
  const boundary = () => {
    empty();
    if (local.size) problem(at, '局部选项跨越语句或分支');
  };
  // Build expression trees lazily. Literals used by effect commands never
  // become runtime stack operations, but reads and arithmetic still do.
  const emitExpr = x => {
    const work = [x];
    while (work.length) {
      const node = work.pop();
      switch (node.kind) {
        case 'ar':
          work.push({ ...node, kind: 'alu' }, node.b, node.a);
          break;
        case 'alu':
          b.emit(node.at, Op.ALU, node.v);
          break;
        case 'rv':
          b.emit(node.at, Op.GET, node.v);
          break;
        case 'd':
          b.emit(node.at, Op.CONST, node.v);
          break;
        default:
          problem(node.at, '需要整数表达式');
      }
    }
  };
  for (let i = 0; i < source.insns.length; i++) {
    at = file + '#' + i;
    const e = source.insns[i];
    if (labels.has(i)) {
      boundary();
      for (const name of labels.get(i)) b.mark(at, b.address(at, name));
    }
    if (!e || !Object.hasOwn(keys, e.t)) problem(at, '未支持 BGI 指令 ' + String(e?.t));
    for (const key of Object.keys(e))
      if (key !== 't' && !keys[e.t].includes(key)) problem(at, '不能忽略 BGI 修饰 ' + key);
    const push = (kind, v) => stack.push({ kind, v, at });
    switch (e.t) {
      case 'lbl':
        break;
      case 'd':
        push('d', integer(e.v, -2147483648, 2147483647, at));
        break;
      case 'bo':
        push('bo', integer(e.v, 0, 4 * (S.OPTIONS - 1), at));
        break;
      case 's':
        if (typeof e.v !== 'string') problem(at, 's 需要字符串');
        push('s', e.v);
        break;
      case 'o':
        push('o', string(e.v, at));
        break;
      case 'mv': {
        const value = pop(),
          address = pop();
        if (address.kind !== 'bo' || address.v % 4 || value.kind !== 's' || local.has(address.v))
          problem(at, '只支持用独立的局部地址构造选项');
        empty();
        local.set(address.v, value.v);
        break;
      }
      case 'rv':
        push('rv', slot());
        break;
      case 'wv': {
        const val = pop(),
          dest = slot();
        boundary();
        emitExpr(val);
        b.emit(at, Op.PUT, dest);
        break;
      }
      case 'ar': {
        if (!Object.hasOwn(arithmetic, e.op)) problem(at, '未支持算术 ' + e.op);
        const right = pop(),
          left = pop();
        stack.push({ kind: 'ar', v: arithmetic[e.op], a: left, b: right, at });
        break;
      }
      case 'jmp': {
        const dest = target();
        boundary();
        b.jump(at, Op.JUMP, dest);
        break;
      }
      case 'jc': {
        const dest = target(),
          v = pop();
        boundary();
        emitExpr(v);
        b.jump(at, integer(e.m, 0, 1, at) ? Op.JNZ : Op.JZ, dest);
        break;
      }
      case 'c': {
        const name = pop();
        if (name.kind !== 's') problem(at, '命令名必须是常量字符串');
        const args = stack.splice(0).map(x => {
          if (x.kind === 'bo' && name.v === '_SelectEx' && x.v === 0) return 0;
          if (x.kind !== 's' && x.kind !== 'd') problem(at, '命令参数需要可静态确定的常量');
          return x.v;
        });
        command(b, at, name.v, args, local);
        break;
      }
      case 'p': {
        const text = pop(),
          who = pop();
        if (text.kind !== 's' || who.kind !== 's') problem(at, 'p 需要姓名和正文');
        const n = integer(e.n ?? 0, 0, 3, at);
        for (let i = 0; i < n; i++) if (num(pop()) !== 0) problem(at, '未支持的消息标志');
        boundary();
        b.say(at, who.v, text.v);
        break;
      }
      case 'ret':
      case 'f4':
      case 'f9':
        boundary();
        b.emit(at, Op.END);
        break;
    }
    if (stack.length > S.STACK) problem(at, 'BGI 栈超限');
  }
  boundary();
}
