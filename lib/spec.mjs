// Wire contract. tools/contract.mjs generates the matching C++ names.
const ids = names => Object.freeze(Object.fromEntries(names.split(' ').map((k, i) => [k, i])));
export const Op = ids(
  'END SAY IMAGE TRANS BGM SE VOICE WAIT CHOOSE ITEM JUMP JZ JNZ CALL RETURN CONST GET PUT ALU RAND MOVE HOST BACKLAY PARALLEL TRACK'
);
export const Alu = ids('ADD SUB MUL DIV MOD EQ NE LT LE GT GE AND OR NOT NEG');
export const Phase = ids('TITLE TEXT CHOICE TIMER END HOST');
export const Action = ids('START NEXT PICK TICK SKIP REPLY CANCEL_HOST');
export const Fault = ids(
  'OK FORMAT VERSION INTEGRITY LIMIT STRING INSTRUCTION TARGET OPERAND ORDER STALE OPTION BUDGET UNDERFLOW OVERFLOW ARITHMETIC STACK CALL_DEPTH RETURN UNSAFE SAVE_FORMAT SAVE_SCOPE SAVE_STATE UNAVAILABLE'
);
export const Fx = ids('NONE DISSOLVE MOVE PARALLEL');
export const Size = Object.freeze({
  ABI: 1,
  PROGRAM: 0x314e5650,
  SAVE: 0x31535650,
  HEADER: 8,
  WORDS: 6,
  MAX_PROGRAM: 67108864,
  MAX_OPS: 1048576,
  MAX_STRINGS: 262144,
  LAYERS: 8,
  VARS: 64,
  HISTORY: 256,
  OPTIONS: 10,
  EFFECTS: 8,
  DEPTH: 32,
  STACK: 96,
  FUEL: 50000,
  MAX_MS: 3600000,
  VIEW: 184
});
// Offsets, in 32-bit words. Layers have [asset, x, y, opacity]. SFX have [asset, volume].
export const View = Object.freeze({
  PHASE: 0,
  TOKEN: 1,
  PC: 2,
  REMAIN: 3,
  DURATION: 4,
  FX: 5,
  MIX: 6,
  NAME: 7,
  TEXT: 8,
  COUNT: 9,
  MUSIC: 10,
  LEVEL: 11,
  FADE: 12,
  MUSIC_REV: 13,
  VOICE: 14,
  VOICE_LEVEL: 15,
  HISTORY: 16,
  SFX_COUNT: 17,
  HOST: 18,
  ARG: 19,
  STEPS: 20,
  RNG: 21,
  DEPTH: 22,
  MOVING: 23,
  OPTIONS: 24,
  LAYERS: 36,
  PREVIOUS: 68,
  EFFECTS: 100,
  DEST: 116,
  VARS: 120
});
export const schema = { Op, Alu, Phase, Action, Fault, Fx, Size, View };
export const keyOf = (type, id) => Object.keys(type).find(k => type[k] === id);
