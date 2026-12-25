// Generated from lib/spec.mjs. Run node tools/contract.mjs.
#pragma once
namespace Op {
constexpr unsigned END = 0u;
constexpr unsigned SAY = 1u;
constexpr unsigned IMAGE = 2u;
constexpr unsigned TRANS = 3u;
constexpr unsigned BGM = 4u;
constexpr unsigned SE = 5u;
constexpr unsigned VOICE = 6u;
constexpr unsigned WAIT = 7u;
constexpr unsigned CHOOSE = 8u;
constexpr unsigned ITEM = 9u;
constexpr unsigned JUMP = 10u;
constexpr unsigned JZ = 11u;
constexpr unsigned JNZ = 12u;
constexpr unsigned CALL = 13u;
constexpr unsigned RETURN = 14u;
constexpr unsigned CONST = 15u;
constexpr unsigned GET = 16u;
constexpr unsigned PUT = 17u;
constexpr unsigned ALU = 18u;
constexpr unsigned RAND = 19u;
constexpr unsigned MOVE = 20u;
constexpr unsigned HOST = 21u;
constexpr unsigned BACKLAY = 22u;
constexpr unsigned PARALLEL = 23u;
constexpr unsigned TRACK = 24u;
}
namespace Alu {
constexpr unsigned ADD = 0u;
constexpr unsigned SUB = 1u;
constexpr unsigned MUL = 2u;
constexpr unsigned DIV = 3u;
constexpr unsigned MOD = 4u;
constexpr unsigned EQ = 5u;
constexpr unsigned NE = 6u;
constexpr unsigned LT = 7u;
constexpr unsigned LE = 8u;
constexpr unsigned GT = 9u;
constexpr unsigned GE = 10u;
constexpr unsigned AND = 11u;
constexpr unsigned OR = 12u;
constexpr unsigned NOT = 13u;
constexpr unsigned NEG = 14u;
}
namespace Phase {
constexpr unsigned TITLE = 0u;
constexpr unsigned TEXT = 1u;
constexpr unsigned CHOICE = 2u;
constexpr unsigned TIMER = 3u;
constexpr unsigned END = 4u;
constexpr unsigned HOST = 5u;
}
namespace Action {
constexpr unsigned START = 0u;
constexpr unsigned NEXT = 1u;
constexpr unsigned PICK = 2u;
constexpr unsigned TICK = 3u;
constexpr unsigned SKIP = 4u;
constexpr unsigned REPLY = 5u;
constexpr unsigned CANCEL_HOST = 6u;
}
namespace Fault {
constexpr unsigned OK = 0u;
constexpr unsigned FORMAT = 1u;
constexpr unsigned VERSION = 2u;
constexpr unsigned INTEGRITY = 3u;
constexpr unsigned LIMIT = 4u;
constexpr unsigned STRING = 5u;
constexpr unsigned INSTRUCTION = 6u;
constexpr unsigned TARGET = 7u;
constexpr unsigned OPERAND = 8u;
constexpr unsigned ORDER = 9u;
constexpr unsigned STALE = 10u;
constexpr unsigned OPTION = 11u;
constexpr unsigned BUDGET = 12u;
constexpr unsigned UNDERFLOW = 13u;
constexpr unsigned OVERFLOW = 14u;
constexpr unsigned ARITHMETIC = 15u;
constexpr unsigned STACK = 16u;
constexpr unsigned CALL_DEPTH = 17u;
constexpr unsigned RETURN = 18u;
constexpr unsigned UNSAFE = 19u;
constexpr unsigned SAVE_FORMAT = 20u;
constexpr unsigned SAVE_SCOPE = 21u;
constexpr unsigned SAVE_STATE = 22u;
constexpr unsigned UNAVAILABLE = 23u;
}
namespace Fx {
constexpr unsigned NONE = 0u;
constexpr unsigned DISSOLVE = 1u;
constexpr unsigned MOVE = 2u;
constexpr unsigned PARALLEL = 3u;
}
namespace Size {
constexpr unsigned ABI = 1u;
constexpr unsigned PROGRAM = 827217488u;
constexpr unsigned SAVE = 827545168u;
constexpr unsigned HEADER = 8u;
constexpr unsigned WORDS = 6u;
constexpr unsigned MAX_PROGRAM = 67108864u;
constexpr unsigned MAX_OPS = 1048576u;
constexpr unsigned MAX_STRINGS = 262144u;
constexpr unsigned LAYERS = 8u;
constexpr unsigned VARS = 64u;
constexpr unsigned HISTORY = 256u;
constexpr unsigned OPTIONS = 10u;
constexpr unsigned EFFECTS = 8u;
constexpr unsigned DEPTH = 32u;
constexpr unsigned STACK = 96u;
constexpr unsigned FUEL = 50000u;
constexpr unsigned MAX_MS = 3600000u;
constexpr unsigned VIEW = 184u;
}
namespace View {
constexpr unsigned PHASE = 0u;
constexpr unsigned TOKEN = 1u;
constexpr unsigned PC = 2u;
constexpr unsigned REMAIN = 3u;
constexpr unsigned DURATION = 4u;
constexpr unsigned FX = 5u;
constexpr unsigned MIX = 6u;
constexpr unsigned NAME = 7u;
constexpr unsigned TEXT = 8u;
constexpr unsigned COUNT = 9u;
constexpr unsigned MUSIC = 10u;
constexpr unsigned LEVEL = 11u;
constexpr unsigned FADE = 12u;
constexpr unsigned MUSIC_REV = 13u;
constexpr unsigned VOICE = 14u;
constexpr unsigned VOICE_LEVEL = 15u;
constexpr unsigned HISTORY = 16u;
constexpr unsigned SFX_COUNT = 17u;
constexpr unsigned HOST = 18u;
constexpr unsigned ARG = 19u;
constexpr unsigned STEPS = 20u;
constexpr unsigned RNG = 21u;
constexpr unsigned DEPTH = 22u;
constexpr unsigned MOVING = 23u;
constexpr unsigned OPTIONS = 24u;
constexpr unsigned LAYERS = 36u;
constexpr unsigned PREVIOUS = 68u;
constexpr unsigned EFFECTS = 100u;
constexpr unsigned DEST = 116u;
constexpr unsigned VARS = 120u;
}
