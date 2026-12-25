// A bounded integer expression language. Neither script nor snapshot is ever evaluated as JS.
import { Op, Alu, Size } from './spec.mjs';
import { integer, problem } from './ir.mjs';
const ops = new Map([
  ['||', [1, Alu.OR]],
  ['&&', [2, Alu.AND]],
  ['==', [3, Alu.EQ]],
  ['!=', [3, Alu.NE]],
  ['<', [4, Alu.LT]],
  ['<=', [4, Alu.LE]],
  ['>', [4, Alu.GT]],
  ['>=', [4, Alu.GE]],
  ['+', [5, Alu.ADD]],
  ['-', [5, Alu.SUB]],
  ['*', [6, Alu.MUL]],
  ['/', [6, Alu.DIV]],
  ['%', [6, Alu.MOD]]
]);
export function variable(s, at) {
  if (!/^f\.v(?:0|[1-9]\d*)$/.test(s)) problem(at, '只支持 f.v0 到 f.v63 的整数变量');
  return integer(Number(s.slice(3)), 0, Size.VARS - 1, at);
}
export function expression(b, at, source) {
  if (typeof source !== 'string' || source.length > 4096) problem(at, '表达式为空或过长');
  const pattern = /\s+|f\.v\d+|\d+|true|false|rand|==|!=|>=|<=|&&|\|\||[()!><+\-*/%]/y;
  const tokens = [];
  for (let i = 0; i < source.length; ) {
    pattern.lastIndex = i;
    const match = pattern.exec(source);
    if (!match) problem(at, '不支持的表达式片段 ' + source.slice(i, i + 24));
    if (match[0].trim()) tokens.push(match[0]);
    i = pattern.lastIndex;
  }
  let pos = 0;
  const expect = s => {
    if (tokens[pos++] !== s) problem(at, '需要 ' + s);
  };
  const emit = (op, arg) => b.emit(at, op, arg);
  function parse(min, depth) {
    if (depth > 64) problem(at, '表达式嵌套过深');
    const a = tokens[pos++];
    if (a === '(') {
      parse(1, depth + 1);
      expect(')');
    } else if (a === '-' && tokens[pos] === '2147483648') {
      pos++;
      emit(Op.CONST, -2147483648);
    } else if (a === '!' || a === '-') {
      parse(7, depth + 1);
      emit(Op.ALU, a === '!' ? Alu.NOT : Alu.NEG);
    } else if (a === 'true' || a === 'false') emit(Op.CONST, Number(a === 'true'));
    else if (a === 'rand') {
      expect('(');
      emit(Op.RAND, integer(Number(tokens[pos++]), 1, 2147483647, at));
      expect(')');
    } else if (/^\d+$/.test(a)) emit(Op.CONST, integer(Number(a), 0, 2147483647, at));
    else if (a?.startsWith('f.')) emit(Op.GET, variable(a, at));
    else problem(at, '表达式缺少操作数');
    while (ops.has(tokens[pos]) && ops.get(tokens[pos])[0] >= min) {
      const [rank, op] = ops.get(tokens[pos++]);
      if (op === Alu.AND || op === Alu.OR) {
        const short = Symbol(),
          end = Symbol();
        b.jump(at, op === Alu.AND ? Op.JZ : Op.JNZ, short);
        parse(rank + 1, depth + 1);
        emit(Op.ALU, Alu.NOT);
        emit(Op.ALU, Alu.NOT);
        b.jump(at, Op.JUMP, end);
        b.mark(at, short);
        emit(Op.CONST, Number(op === Alu.OR));
        b.mark(at, end);
      } else {
        parse(rank + 1, depth + 1);
        emit(Op.ALU, op);
      }
    }
  }
  parse(1, 0);
  if (pos !== tokens.length) problem(at, '表达式末尾有多余内容');
}
export function assignment(b, at, source) {
  const m = /^\s*(f\.v\d+)\s*([+\-*]?)=(?!=)\s*(.+?)\s*;?\s*$/.exec(source);
  if (!m) problem(at, '只允许整数变量赋值');
  const slot = variable(m[1], at);
  if (m[2]) b.emit(at, Op.GET, slot);
  expression(b, at, m[3]);
  if (m[2]) b.emit(at, Op.ALU, ops.get(m[2])[1]);
  b.emit(at, Op.PUT, slot);
}
