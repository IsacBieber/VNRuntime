import { Op, Alu, Size as S } from './spec.mjs';
const encoder = new TextEncoder();
export function problem(at, message) {
  throw Object.assign(new Error((at || 'program') + ' · ' + message), { source: at });
}
export function integer(x, lo, hi, at) {
  if (!Number.isSafeInteger(x) || x < lo || x > hi)
    problem(at, '需要 ' + lo + ' 至 ' + hi + ' 的整数，收到 ' + String(x));
  return x;
}
export const identifier = (x, at) => {
  if (typeof x !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x))
    problem(at, '无效标识 ' + String(x));
  return x;
};
// CRC-32 for accidental damage. Identical word omission to the native loader.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
const crcBlocks = new Uint32Array(8 * 256);
crcBlocks.set(crcTable);
for (let i = 256; i < crcBlocks.length; ++i) {
  const prev = crcBlocks[i - 256];
  crcBlocks[i] = (prev >>> 8) ^ crcTable[prev & 255];
}
export function crc(bytes) {
  let c = -1;
  for (let i = 0, end = Math.min(bytes.length, 20); i < end; i++)
    c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 255];
  let i = 24;
  for (; i + 8 <= bytes.length; i += 8) {
    c =
      crcBlocks[1792 + ((c ^ bytes[i]) & 255)] ^
      crcBlocks[1536 + (((c >>> 8) ^ bytes[i + 1]) & 255)] ^
      crcBlocks[1280 + (((c >>> 16) ^ bytes[i + 2]) & 255)] ^
      crcBlocks[1024 + ((c >>> 24) ^ bytes[i + 3])] ^
      crcBlocks[768 + bytes[i + 4]] ^
      crcBlocks[512 + bytes[i + 5]] ^
      crcBlocks[256 + bytes[i + 6]] ^
      crcBlocks[bytes[i + 7]];
  }
  for (; i < bytes.length; i++) c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 255];
  return ~c >>> 0;
}
function wellFormed(s) {
  return typeof s === 'string' && !s.includes('\0') && !/[\uD800-\uDFFF]/u.test(s);
}
const validOpcode = new Set(Object.values(Op));
export class Builder {
  constructor(namespace, { assets, hosts = [] } = {}) {
    this.strings = ['', identifier(namespace, 'namespace')];
    this.interned = new Map([['', 0]]);
    this.code = [];
    this.at = [];
    this.labels = new Map();
    this.fix = [];
    this.assets = assets;
    this.hosts = new Set(hosts);
    this.used = new Map();
  }
  text(s, at, optional = false) {
    if (!wellFormed(s) || (!optional && !s.length)) problem(at, '文本为空或含无效 Unicode');
    if (!this.interned.has(s)) {
      this.interned.set(s, this.strings.length);
      this.strings.push(s);
    }
    return this.interned.get(s);
  }
  resource(s, kind, at) {
    identifier(s, at);
    if (this.assets && (!Object.hasOwn(this.assets, s) || this.assets[s] !== kind))
      problem(at, '清单中缺少 ' + kind + ' 资源 ' + s);
    if (this.used.has(s) && this.used.get(s) !== kind) problem(at, '资源类型冲突 ' + s);
    this.used.set(s, kind);
    return this.text(s, at);
  }
  host(id, slot, at) {
    identifier(id, at);
    if (!this.hosts.has(id)) problem(at, '未声明宿主调用 ' + id);
    this.emit(at, Op.HOST, this.text(id, at), integer(slot, 0, S.VARS - 1, at));
  }
  // A chapter ID is a logical name declared by the build manifest. No script
  // gets to select an arbitrary file on the host. Symbols remain private.
  address(at, label, chapter = this.chapter) {
    if (chapter === undefined) return label;
    if (this.chapter === undefined) problem(at, '跨文件目标需要 .story.json 章节清单');
    return identifier(chapter, at) + '::' + label;
  }
  mark(at, name) {
    if (this.labels.has(name)) problem(at, '重复标签 ' + String(name));
    this.labels.set(name, this.code.length);
    this.lastLabel = this.code.length;
  }
  emit(at, op, ...args) {
    if (!validOpcode.has(op) || args.length >= S.WORDS) problem(at, '无效 IR 指令');
    if (this.code.length >= S.MAX_OPS) problem(at, '指令数量超限');
    const row = [op, ...args];
    for (const x of args) integer(x, -2147483648, 2147483647, at);
    while (row.length < S.WORDS) row.push(0);
    this.at.push(at);
    this.code.push(row);
    return this.code.length - 1;
  }
  jump(at, op, target) {
    this.fix.push([this.emit(at, op), 1, target]);
  }
  say(at, name, text) {
    this.emit(at, Op.SAY, this.text(name, at, true), this.text(text, at));
  }
  image(at, layer, id, x = 0, y = 0, opacity = 255) {
    this.emit(
      at,
      Op.IMAGE,
      integer(layer, 0, S.LAYERS - 1, at),
      id ? this.resource(id, 'image', at) : 0,
      integer(x, -32768, 32767, at),
      integer(y, -32768, 32767, at),
      integer(opacity, 0, 255, at)
    );
  }
  // Single moves keep their original encoding so existing programs and saves
  // remain byte-for-byte identical. A group is one wait plus inline data.
  moves(at, tracks) {
    integer(tracks.length, 1, S.LAYERS, at);
    const used = new Set();
    if (tracks.length > 1) this.emit(at, Op.PARALLEL, tracks.length);
    for (const { where = at, layer, x, y, opacity, time } of tracks) {
      if (used.has(layer)) problem(where, '同一组移动不能重复指定图层 ' + layer);
      used.add(layer);
      this.emit(
        where,
        tracks.length === 1 ? Op.MOVE : Op.TRACK,
        integer(layer, 0, S.LAYERS - 1, where),
        integer(x, -32768, 32767, where),
        integer(y, -32768, 32767, where),
        integer(opacity, 0, 255, where),
        integer(time, 0, S.MAX_MS, where)
      );
    }
  }
  sound(at, op, id, volume = 100, fade = 0) {
    if (!id && op !== Op.BGM) problem(at, '音频资源不能为空');
    this.emit(
      at,
      op,
      id ? this.resource(id, 'audio', at) : 0,
      integer(volume, 0, 100, at),
      integer(fade, 0, op === Op.BGM ? S.MAX_MS : 0, at)
    );
  }
  choice(at, prompt, options, slot = 0) {
    integer(options.length, 1, S.OPTIONS, at);
    this.emit(at, Op.CHOOSE, this.text(prompt, at, true), options.length, integer(slot, 0, S.VARS - 1, at));
    for (const { text, target, where = at } of options) {
      const pc = this.emit(where, Op.ITEM, this.text(text, where));
      this.fix.push([pc, 2, target]);
    }
  }
  finish() {
    if (!this.code.length) problem(null, '程序为空');
    for (const [pc, k, target] of this.fix) {
      const n = this.labels.get(target);
      if (
        !Number.isInteger(n) ||
        n < 0 ||
        n >= this.code.length ||
        [Op.ITEM, Op.TRACK].includes(this.code[n][0])
      )
        problem(this.at[pc], '无效跳转目标 ' + String(target));
      this.code[pc][k] = n;
    }
    // Conservative operand-stack analysis. Timed and user waits are safe boundaries.
    const depth = new Int16Array(this.code.length).fill(-1),
      pending = [[0, 0]];
    while (pending.length) {
      let [pc, d] = pending.pop();
      if (!this.code[pc]) problem(this.at[pc - 1], '流程走出了指令区');
      if (depth[pc] !== -1) {
        if (depth[pc] !== d) problem(this.at[pc], '汇合点栈高度不一致');
        continue;
      }
      depth[pc] = d;
      const [op, a, b] = this.code[pc];
      let pop = 0,
        push = 0;
      if ([Op.GET, Op.CONST, Op.RAND].includes(op)) push = 1;
      if ([Op.PUT, Op.JZ, Op.JNZ, Op.HOST].includes(op)) pop = 1;
      if (op === Op.ALU) {
        pop = a === Alu.NEG || a === Alu.NOT ? 1 : 2;
        push = 1;
      }
      if (d < pop) problem(this.at[pc], '操作数不足');
      d += push - pop;
      if (d > S.STACK) problem(this.at[pc], '操作数栈超限');
      if (
        [
          Op.SAY,
          Op.CHOOSE,
          Op.WAIT,
          Op.TRANS,
          Op.MOVE,
          Op.PARALLEL,
          Op.HOST,
          Op.CALL,
          Op.RETURN,
          Op.END
        ].includes(op) &&
        d
      )
        problem(this.at[pc], '暂停点有未消费的操作数');
      if ([Op.JUMP, Op.JZ, Op.JNZ, Op.CALL].includes(op)) pending.push([a, d]);
      if (op === Op.CHOOSE) {
        for (let i = 0; i < b; i++) pending.push([this.code[pc + 1 + i][2], 0]);
      } else if (op === Op.PARALLEL) pending.push([pc + 1 + a, d]);
      else if (![Op.END, Op.RETURN, Op.JUMP].includes(op)) pending.push([pc + 1, d]);
    }
    if (this.strings.length > S.MAX_STRINGS) problem(null, '字符串数量超限');
    const strings = this.strings.map(s => encoder.encode(s));
    const offsets = S.HEADER + this.code.length * S.WORDS;
    let pos = (offsets + strings.length + 1) * 4;
    const len = strings.reduce((acc, s) => acc + s.length, pos);
    if (len > S.MAX_PROGRAM) problem(null, '程序过大');
    const bytes = new Uint8Array(len);
    const view = new DataView(bytes.buffer);
    const set = (i, val) => view.setUint32(i * 4, val, true);
    [S.PROGRAM, S.ABI, len, this.code.length, strings.length, 0, 0, 0].forEach((x, i) => set(i, x));
    let k = S.HEADER;
    for (const row of this.code) for (const value of row) set(k++, value);
    for (const s of strings) {
      set(k++, pos);
      bytes.set(s, pos);
      pos += s.length;
    }
    set(k, pos);
    set(5, crc(bytes));
    return { bytes, sources: [...this.at], assets: Object.fromEntries(this.used) };
  }
}
