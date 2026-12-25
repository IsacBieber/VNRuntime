import { Builder, integer, identifier, problem } from './ir.mjs';
import { Op, Size as S } from './spec.mjs';
import { expression, assignment, variable } from './expression.mjs';
import { expandKAG } from './macros.mjs';

function tag(raw, at) {
  let i = 0;
  const skip = () => {
    while (/\s/.test(raw[i] || '')) i++;
  };
  const name = () => {
    const re = /[a-zA-Z_][a-zA-Z0-9_]*/y;
    re.lastIndex = i;
    const m = re.exec(raw);
    if (!m) problem(at, '标签或属性名无效');
    i = re.lastIndex;
    return m[0].toLowerCase();
  };
  skip();
  const type = name(),
    a = Object.create(null);
  while (i < raw.length) {
    if (!/\s/.test(raw[i])) problem(at, '属性必须用空格分隔');
    skip();
    if (i === raw.length) break;
    const key = name();
    skip();
    if (Object.hasOwn(a, key) || raw[i++] !== '=') problem(at, '重复属性或缺少等号 ' + key);
    skip();
    let val = '';
    if (raw[i] === '"' || raw[i] === "'") {
      const quote = raw[i++];
      while (i < raw.length && raw[i] !== quote) {
        if (raw[i] === '\\') {
          if (raw[i + 1] !== quote && raw[i + 1] !== '\\') problem(at, '不支持此转义');
          i++;
        }
        val += raw[i++];
      }
      if (raw[i++] !== quote) problem(at, '引号未闭合');
    } else {
      const from = i;
      while (i < raw.length && !/\s/.test(raw[i])) i++;
      if (i === from) problem(at, '缺少属性值 ' + key);
      val = raw.slice(from, i);
    }
    a[key] = val;
  }
  return { type, a, at };
}
function* tokenize(source, file) {
  if (typeof source !== 'string' || source.length > S.MAX_PROGRAM) problem(file, '脚本为空或过大');
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim(),
      at = file + ':' + (i + 1);
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('*')) {
      yield { type: '*', value: line.split('|')[0], at };
      continue;
    }
    if (line.startsWith('@')) {
      yield tag(line.slice(1), at);
      continue;
    }
    let buf = '';
    for (let p = 0; p < line.length; ) {
      if (line[p] !== '[') {
        buf += line[p++];
        continue;
      }
      if (line[p + 1] === '[') {
        buf += '[';
        p += 2;
        continue;
      }
      if (buf) {
        yield { type: '#', value: buf, at };
        buf = '';
      }
      let quote = null;
      const start = ++p;
      for (; p < line.length; p++) {
        const c = line[p];
        if (quote) {
          if (c === '\\') p++;
          else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ']') break;
      }
      if (p >= line.length) problem(at, '标签未闭合');
      yield tag(line.slice(start, p++), at);
    }
    if (buf) yield { type: '#', value: buf, at };
  }
}
const allowed = {
  image: 'layer page storage left top opacity',
  freeimage: 'layer page',
  move: 'layer path time',
  wm: '',
  backlay: '',
  trans: 'method time',
  wt: '',
  playbgm: 'storage volume fadein loop',
  stopbgm: 'time',
  playse: 'storage volume',
  voice: 'storage volume',
  wait: 'time',
  name: 'text',
  r: '',
  p: '',
  l: '',
  cm: '',
  ct: '',
  link: 'target storage',
  endlink: '',
  s: '',
  jump: 'target cond storage',
  call: 'target cond storage',
  return: '',
  if: 'exp',
  elsif: 'exp',
  else: '',
  endif: '',
  eval: 'exp',
  bridge: 'fn arg dest'
};
function dest(value, at) {
  if (typeof value !== 'string' || !/^\*[\p{L}\p{N}_.-]{1,128}$/u.test(value))
    problem(at, '需要本文件内的 *标签');
  return value.slice(1);
}
export function compileKAG(source, config = {}) {
  const b = new Builder(config.namespace, config);
  lowerKAG(b, source, config.file || 'scene.ks');
  return b.finish();
}
export function lowerKAG(b, source, file) {
  const start = b.code.length;
  const target = (a, at) => {
    const label = a.storage !== undefined && a.target === undefined ? '' : dest(a.target, at);
    return b.address(at, label, a.storage);
  };
  let who = '',
    text = '',
    link = null,
    choices = [],
    staged = null,
    waiting = '',
    lastAt = file;
  const conditions = [],
    moves = [];
  for (const { type: t, a, at, value } of expandKAG(tokenize(source, file), allowed)) {
    lastAt = at;
    if (waiting && t !== waiting && !(waiting === 'wm' && t === 'move'))
      problem(at, '需要显式等待标签 ' + waiting);
    if (t === '#') {
      if (link) link.text += value;
      else if (choices.length) problem(at, '选项之间不得插入文本');
      else text += value;
      continue;
    }
    if (link && t !== 'endlink') problem(at, '链接内仅支持文字');
    if (choices.length && !['link', 'endlink', 's'].includes(t)) problem(at, '选项组缺少 [s]');
    if (staged && !['image', 'freeimage', 'trans'].includes(t)) problem(at, '背面图层需要 [trans] 提交');
    if (text && !['r', 'p', 'l', 'link', 'endlink', 's'].includes(t)) problem(at, '正文缺少 [p] 或 [l]');
    if (t === '*') {
      b.mark(at, b.address(at, dest(value, at)));
      continue;
    }
    if (!Object.hasOwn(allowed, t)) problem(at, '未支持 KAG 标签 ' + t);
    for (const k of Object.keys(a)) if (!allowed[t].split(' ').includes(k)) problem(at, t + ' 不支持属性 ' + k);
    const number = (key, fallback, lo = 0, hi = S.MAX_MS) => {
      const s = a[key] ?? fallback;
      if (!/^-?\d+$/.test(String(s))) problem(at, key + ' 需要整数');
      return integer(Number(s), lo, hi, at);
    };
    const layer = () => (a.layer === 'base' ? 0 : number('layer', undefined, 0, S.LAYERS - 2) + 1);
    const vol = () => number('volume', 100, 0, 100);
    switch (t) {
      case 'name':
        if (a.text == null) problem(at, 'name 缺少 text');
        who = a.text;
        break;
      case 'r':
        text += '\n';
        break;
      case 'p':
      case 'l':
        b.say(at, who, text);
        text = '';
        if (t === 'p') who = '';
        break;
      case 'cm':
      case 'ct':
        who = '';
        break;
      case 'link':
        link = { where: at, target: target(a, at), text: '' };
        break;
      case 'endlink':
        if (!link || !link.text) problem(at, '没有配对的链接或选项为空');
        choices.push(link);
        link = null;
        break;
      case 's':
        if (choices.length) {
          b.choice(at, text, choices);
          choices = [];
        } else {
          if (text) problem(at, '结束前需要 [p] 或 [l]');
          b.emit(at, Op.END);
        }
        text = who = '';
        break;
      case 'backlay':
        b.emit(at, Op.BACKLAY);
        staged = [];
        break;
      case 'image':
      case 'freeimage': {
        const back = (a.page ?? 'fore') === 'back';
        if ((a.page && a.page !== 'fore' && a.page !== 'back') || back !== !!staged)
          problem(at, '仅支持前景，或 [backlay] 后的 page=back');
        const args = [
          at,
          layer(),
          t === 'image' ? identifier(a.storage, at) : '',
          number('left', 0, -32768, 32767),
          number('top', 0, -32768, 32767),
          number('opacity', 255, 0, 255)
        ];
        if (staged) staged.push(args);
        else b.image(...args);
        break;
      }
      case 'trans':
        if (!staged?.length || (a.method ?? 'crossfade') !== 'crossfade')
          problem(at, '转场需要背面图层且只支持 crossfade');
        for (const row of staged) b.image(...row);
        b.emit(at, Op.TRANS, number('time'));
        staged = null;
        waiting = 'wt';
        break;
      case 'wt':
      case 'wm':
        if (waiting !== t) problem(at, '没有对应的转场或移动');
        if (t === 'wm') {
          b.moves(moves[0].where, moves);
          moves.length = 0;
        }
        waiting = '';
        break;
      case 'move': {
        const m = /^\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*\)$/.exec(a.path || '');
        if (!m) problem(at, 'move 支持一个 (x,y,opacity) 终点');
        if (moves.length >= S.LAYERS) problem(at, '同组移动图层数量超限');
        moves.push({ where: at, layer: layer(), x: +m[1], y: +m[2], opacity: +m[3], time: number('time') });
        waiting = 'wm';
        break;
      }
      case 'playbgm':
        if ((a.loop ?? 'true') !== 'true') problem(at, '背景音乐只支持循环');
        b.sound(at, Op.BGM, identifier(a.storage, at), vol(), number('fadein', 0));
        break;
      case 'stopbgm':
        b.sound(at, Op.BGM, '', 0, number('time', 400));
        break;
      case 'playse':
      case 'voice':
        b.sound(at, t === 'voice' ? Op.VOICE : Op.SE, identifier(a.storage, at), vol());
        break;
      case 'wait':
        b.emit(at, Op.WAIT, number('time'));
        break;
      case 'eval':
        assignment(b, at, a.exp);
        break;
      case 'bridge':
        expression(b, at, a.arg ?? '0');
        b.host(a.fn, variable(a.dest, at), at);
        break;
      case 'jump':
      case 'call': {
        const skip = Symbol();
        if (a.cond != null) {
          expression(b, at, a.cond);
          b.jump(at, Op.JZ, skip);
        }
        b.jump(at, t === 'jump' ? Op.JUMP : Op.CALL, target(a, at));
        b.mark(at, skip);
        break;
      }
      case 'return':
        b.emit(at, Op.RETURN);
        break;
      case 'if': {
        const context = { end: Symbol(), next: Symbol(), at };
        conditions.push(context);
        expression(b, at, a.exp);
        b.jump(at, Op.JZ, context.next);
        break;
      }
      case 'elsif':
      case 'else': {
        const ctx = conditions.at(-1);
        if (!ctx?.next) problem(at, '分支缺少 if 或 else 重复');
        b.jump(at, Op.JUMP, ctx.end);
        b.mark(at, ctx.next);
        ctx.next = null;
        if (t === 'elsif') {
          ctx.next = Symbol();
          expression(b, at, a.exp);
          b.jump(at, Op.JZ, ctx.next);
        }
        break;
      }
      case 'endif': {
        const ctx = conditions.pop();
        if (!ctx) problem(at, '缺少 if');
        if (ctx.next) b.mark(at, ctx.next);
        b.mark(at, ctx.end);
        break;
      }
      default:
        problem(at, '未实现标签 ' + t);
    }
  }
  if (text || staged || conditions.length || waiting || link || choices.length)
    problem(lastAt, '脚本末尾存在未完成的语句');
  if (b.code.length === start) problem(file, '脚本为空');
  if (b.code.at(-1)[0] !== Op.END || b.lastLabel === b.code.length) b.emit(lastAt, Op.END);
}
