import { View as V, Size as S, Op, Action, Phase, Fx, Fault, keyOf } from './spec.mjs';

export class EngineError extends Error {
  constructor(code, source, pc) {
    super((source || 'IR ' + pc) + ' · ' + code);
    this.code = code;
    this.pc = pc;
    this.source = source;
  }
}
// Prefer the typed-array native implementation. A short, allocation-bounded
// fallback also covers pre-2025 WebViews and desktops without that API.
const baseAlphabet = new TextEncoder().encode(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
);
const ascii = new TextDecoder();
export const base64 = bytes => {
  if (bytes.toBase64) return bytes.toBase64();
  const n = bytes.length,
    out = new Uint8Array(Math.ceil(n / 3) * 4),
    table = baseAlphabet;
  let p = 0;
  for (let i = 0; i < n; i += 3) {
    const block = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[p++] = table[block >>> 18];
    out[p++] = table[(block >>> 12) & 63];
    out[p++] = table[(block >>> 6) & 63];
    out[p++] = table[block & 63];
  }
  if (n % 3) out[p - 1] = 61;
  if (n % 3 === 1) out[p - 2] = 61;
  return ascii.decode(out);
};
export const unbase64 = s => {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const binary = atob(s),
    bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export class WasmBackend {
  constructor(wasm, program) {
    if (!(program instanceof Uint8Array) || program.byteLength > S.MAX_PROGRAM)
      throw new EngineError('LIMIT', 'program', 0);
    const module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
    const api = (this.api = new WebAssembly.Instance(module, {}).exports);
    this.ptr = api.__heap_base.value;
    this.saveBytes = api.vn_save_size();
    this.work = (this.ptr + api.vn_size() + 7) & ~7;
    const src = this.work + Math.max(this.saveBytes, 16 * S.HISTORY, S.VIEW * 4);
    const grow = Math.ceil((src + program.length - api.memory.buffer.byteLength) / 65536);
    if (grow > 0) api.memory.grow(grow);
    new Uint8Array(api.memory.buffer, src, program.length).set(program);
    this.status = api.vn_open(this.ptr, src, program.length);
  }
  pc() {
    return this.api.vn_error_pc(this.ptr);
  }
  send(action, value, token) {
    return this.api.vn_event(this.ptr, action, value, token);
  }
  read(history, count) {
    const n = history ? count * 4 : S.VIEW;
    const res = (history ? this.api.vn_history : this.api.vn_view)(this.ptr, this.work, n);
    if (res) throw new EngineError(keyOf(Fault, res), 'read', this.pc());
    return new Uint32Array(this.api.memory.buffer, this.work, n).slice();
  }
  save() {
    const err = this.api.vn_save(this.ptr, this.work, this.saveBytes);
    if (err) throw new EngineError(keyOf(Fault, err), 'save', this.pc());
    return new Uint8Array(this.api.memory.buffer, this.work, this.saveBytes).slice();
  }
  transfer(bytes, apply) {
    if (bytes.byteLength !== this.saveBytes) return Fault.SAVE_FORMAT;
    new Uint8Array(this.api.memory.buffer, this.work, this.saveBytes).set(bytes);
    return (apply ? this.api.vn_restore : this.api.vn_validate_save)(this.ptr, this.work, bytes.length);
  }
  restore(bytes) {
    return this.transfer(bytes, true);
  }
  validate(bytes) {
    return this.transfer(bytes, false);
  }
}

// Hosts must pair bytecode with its own immutable pool. Decode referenced strings only.
function stringPool(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const table = 4 * (S.HEADER + S.WORDS * view.getUint32(12, true));
  const count = view.getUint32(16, true);
  const cache = new Array(count);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return id => {
    if (!Number.isInteger(id) || id < 0 || id >= count) throw new EngineError('STRING', 'pool', id);
    const at = table + 4 * id;
    return (cache[id] ??= decoder.decode(
      bytes.subarray(view.getUint32(at, true), view.getUint32(at + 4, true))
    ));
  };
}

// The wire enums are fixed for the lifetime of this module. Resolve the
// names once and keep returning independent, mutable frame snapshots.
const phaseNames = [];
const effectNames = [];
for (const name of Object.keys(Phase)) phaseNames[Phase[name]] = name.toLowerCase();
for (const name of Object.keys(Fx)) effectNames[Fx[name]] = name;

export class Machine {
  constructor(backend, { bytes, sources = [] }) {
    this.backend = backend;
    this.sources = sources;
    this.check(backend.status);
    this.tape = Uint8Array.from(bytes);
    this.str = stringPool(this.tape);
    this.namespace = this.str(1);
    this.refresh();
  }
  check(code) {
    if (code) {
      const pc = this.backend.pc();
      throw new EngineError(keyOf(Fault, code) || 'UNAVAILABLE', this.sources[pc], pc);
    }
  }
  refresh() {
    const w = (this.words = this.backend.read(false, 0));
    const str = this.str;
    const layer = k => ({ asset: str(w[k]), x: w[k + 1] | 0, y: w[k + 2] | 0, opacity: w[k + 3] });
    const layers = offset => {
      const result = new Array(S.LAYERS);
      for (let i = 0; i < S.LAYERS; ++i) result[i] = layer(offset + 4 * i);
      return result;
    };
    const phase = phaseNames[w[V.PHASE]];
    if (phase === undefined) throw new EngineError('INSTRUCTION', this.sources[w[V.PC]], w[V.PC]);
    const choices = [];
    for (let i = 0; i < w[V.COUNT]; ++i) choices.push(str(w[V.OPTIONS + i]));
    const effects = [];
    for (let i = 0; i < w[V.SFX_COUNT]; ++i) {
      const k = V.EFFECTS + 2 * i;
      effects.push({ asset: str(w[k]), volume: w[k + 1] });
    }
    const variables = new Array(S.VARS);
    for (let i = 0; i < S.VARS; ++i) variables[i] = w[V.VARS + i] | 0;
    this.frame = {
      phase,
      token: w[V.TOKEN],
      pc: w[V.PC],
      source: this.sources[w[V.PC]],
      name: str(w[V.NAME]),
      text: str(w[V.TEXT]),
      choices,
      layers: layers(V.LAYERS),
      before: w[V.FX] === Fx.DISSOLVE ? layers(V.PREVIOUS) : null,
      motion:
        w[V.FX] === Fx.MOVE
          ? { index: w[V.MOVING], from: layer(V.PREVIOUS + 4 * w[V.MOVING]), to: layer(V.DEST) }
          : null,
      fx: effectNames[w[V.FX]],
      mix: w[V.MIX] / 65535,
      remain: w[V.REMAIN],
      duration: w[V.DURATION],
      music: { asset: str(w[V.MUSIC]), volume: w[V.LEVEL], fade: w[V.FADE], revision: w[V.MUSIC_REV] },
      voice: { asset: str(w[V.VOICE]), volume: w[V.VOICE_LEVEL] },
      effects,
      host: str(w[V.HOST]),
      arg: w[V.ARG] | 0,
      history: w[V.HISTORY],
      steps: w[V.STEPS],
      variables,
      seed: w[V.RNG],
      depth: w[V.DEPTH]
    };
    if (w[V.FX] === Fx.PARALLEL) {
      // Native validation guarantees one non-branchable row per layer.
      // Decode once per committed frame, never across JNI on animation frames.
      const tape = new DataView(this.tape.buffer);
      const header = 4 * (S.HEADER + w[V.PC] * S.WORDS);
      const count = tape.getUint32(header + 4, true);
      if (count < 2 || count > S.LAYERS || tape.getUint32(header, true) !== Op.PARALLEL)
        throw new EngineError('INSTRUCTION', this.frame.source, w[V.PC]);
      const tracks = new Array(count);
      for (let i = 0; i < count; ++i) {
        const off = header + 4 * S.WORDS * (i + 1);
        const index = tape.getUint32(off + 4, true);
        const from = layer(V.PREVIOUS + 4 * index);
        const to = {
          asset: from.asset,
          x: tape.getInt32(off + 8, true),
          y: tape.getInt32(off + 12, true),
          opacity: tape.getUint32(off + 16, true)
        };
        tracks[i] = { index, from, to, duration: tape.getUint32(off + 20, true) };
      }
      this.frame.tracks = tracks;
    }
    return this.frame;
  }
  event(action, value = 0, token = this.frame.token) {
    if (
      !Number.isInteger(action) ||
      action < 0 ||
      action > Action.CANCEL_HOST ||
      !Number.isInteger(value) ||
      value < -2147483648 ||
      value > 2147483647 ||
      !Number.isInteger(token) ||
      token < 1 ||
      token > 0xffffffff
    )
      throw new EngineError('OPERAND', this.frame.source, this.frame.pc);
    this.check(this.backend.send(action, value, token));
    return this.refresh();
  }
  history() {
    const entries = this.backend.read(true, this.frame.history);
    const rows = new Array(this.frame.history);
    for (let i = 0; i < rows.length; ++i) {
      rows[i] = {
        name: this.str(entries[4 * i]),
        text: this.str(entries[4 * i + 1]),
        voice: this.str(entries[4 * i + 2]),
        volume: entries[4 * i + 3]
      };
    }
    return rows;
  }
  save() {
    return this.backend.save();
  }
  captureText() {
    return this.backend.captureText?.() ?? base64(this.save());
  }
  validateText(blob) {
    return this.backend.validateText?.(blob) ?? this.backend.validate(unbase64(blob));
  }
  // Portable records have a wider trust boundary than in-process saves. Check
  // the role of each referenced string and derive the preview from the tape.
  describeText(blob) {
    this.check(this.validateText(blob));
    const v = new DataView(this.tape.buffer);
    const data = new DataView(unbase64(blob).buffer);
    const get = i => data.getUint32(4 * i, true);
    const cmd = (pc, i) => v.getUint32(4 * (S.HEADER + S.WORDS * pc + i), true);
    if (!this.media) {
      const images = new Set([0]),
        music = new Set([0]),
        voices = new Set([0]);
      for (let pc = 0; pc < v.getUint32(12, true); pc++) {
        switch (cmd(pc, 0)) {
          case Op.IMAGE:
            images.add(cmd(pc, 2));
            break;
          case Op.BGM:
            music.add(cmd(pc, 1));
            break;
          case Op.VOICE:
            voices.add(cmd(pc, 1));
            break;
        }
      }
      this.media = { images, music, voices };
    }
    const checkId = (allowed, id) => {
      if (!allowed.has(id)) throw new EngineError('SAVE_STATE', 'media', get(7));
    };
    const { images, music, voices } = this.media;
    const layers = 10 + S.VARS + S.DEPTH,
      audio = layers + 4 * S.LAYERS;
    for (let i = 0; i < S.LAYERS; i++) checkId(images, get(layers + 4 * i));
    checkId(music, get(audio));
    checkId(voices, get(audio + 4));
    for (let i = 0; i < get(audio + 6); i++) checkId(voices, get(audio + 8 + 3 * i));
    const pc = get(7);
    return this.str(cmd(pc, 0) === Op.SAY ? cmd(pc, 2) : cmd(pc, 1) || cmd(pc + 1, 1)).slice(0, 100);
  }
  installText(blob) {
    if (!this.backend.installText) return this.restore(unbase64(blob));
    this.check(this.backend.installText(blob));
    return this.refresh();
  }
  restore(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new EngineError('SAVE_FORMAT', 'restore', 0);
    this.check(this.backend.restore(bytes));
    return this.refresh();
  }
}
export function fromWasm(wasm, program) {
  return new Machine(new WasmBackend(wasm, program.bytes), program);
}
