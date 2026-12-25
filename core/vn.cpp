#include "vn.h"
#include "contract.h"
#if defined(__wasm__)
using Address = __UINTPTR_TYPE__;
inline void* operator new(__SIZE_TYPE__, void* p) noexcept { return p; }
extern "C" void* memset(void* dest, int value, __SIZE_TYPE__ n) {
    auto* p = static_cast<unsigned char*>(dest);
    for (__SIZE_TYPE__ i = 0; i < n; ++i)
        p[i] = static_cast<unsigned char>(value);
    return dest;
}
extern "C" void* memcpy(void* dest, const void* src, __SIZE_TYPE__ n) {
    auto* p = static_cast<unsigned char*>(dest);
    auto* q = static_cast<const unsigned char*>(src);
    for (__SIZE_TYPE__ i = 0; i < n; ++i)
        p[i] = q[i];
    return dest;
}
#else
#include <new>
#include <cstdint>
#include <cstring>
using Address = std::uintptr_t;
#endif

namespace {
using U = unsigned;
using I = int;
using Byte = unsigned char;
using Wide = long long;
using namespace Size;
static_assert(sizeof(U) == 4 && sizeof(I) == 4 && sizeof(Wide) == 8, "requires 32-bit words");
static_assert(View::VARS + VARS == VIEW && View::PREVIOUS + 4 * LAYERS <= View::EFFECTS);
static_assert(View::MOVING < View::OPTIONS && View::OPTIONS + OPTIONS <= View::LAYERS);
static_assert(View::EFFECTS + 2 * EFFECTS <= View::DEST && View::DEST + 4 <= View::VARS);
constexpr I minInt = -2147483647 - 1;
constexpr I maxInt = 2147483647;
constexpr U readyMark = 0x564e5231;
inline U word(const Byte* b, U i) {
    const auto p = b + 4 * i;
    return U(p[0]) | (U(p[1]) << 8) | (U(p[2]) << 16) | (U(p[3]) << 24);
}
inline void put(Byte* b, U i, U x) {
    for (U j = 0; j < 4; ++j)
        b[4 * i + j] = Byte(x >> (8 * j));
}
constexpr I signedWord(U v) { return v <= U(maxInt) ? I(v) : -1 - I(~v); }
inline void copyBytes(void* dest, const void* source, U n) {
#if defined(__wasm__)
    __builtin_memcpy(dest, source, n);
#else
    std::memcpy(dest, source, n);
#endif
}
struct Crc {
    U table[8][256]{};
    constexpr Crc() {
        for (U i = 0; i < 256; ++i) {
            U n = i;
            for (int j = 0; j < 8; ++j)
                n = (n >> 1) ^ ((n & 1) ? 0xedb88320u : 0u);
            table[0][i] = n;
        }
        for (U j = 1; j < 8; ++j) {
            for (U i = 0; i < 256; ++i) {
                const U n = table[j - 1][i];
                table[j][i] = (n >> 8) ^ table[0][n & 255];
            }
        }
    }
    U span(const Byte* p, U n, U c) const {
        while (n >= 8) {
            const U lo = word(p, 0) ^ c, hi = word(p, 1);
            c = table[7][lo & 255] ^ table[6][(lo >> 8) & 255] ^ table[5][(lo >> 16) & 255] ^
                table[4][lo >> 24] ^ table[3][hi & 255] ^ table[2][(hi >> 8) & 255] ^
                table[1][(hi >> 16) & 255] ^ table[0][hi >> 24];
            p += 8;
            n -= 8;
        }
        for (U i = 0; i < n; ++i)
            c = (c >> 8) ^ table[0][(c ^ p[i]) & 255];
        return c;
    }
};
constexpr Crc lut;
U checksum(const Byte* p, U n) {
    // Headers have already been validated. Omit word five entirely.
    return ~lut.span(p + 24, n - 24, lut.span(p, 20, ~0u));
}
bool utf8(const Byte* p, U n) {
    for (U i = 0; i < n;) {
        U a = p[i++];
        if (a < 128) {
            if (!a)
                return false;
            continue;
        }
        if (a < 194 || a > 244)
            return false;
        U follow = a < 224 ? 1 : a < 240 ? 2 : 3;
        if (n - i < follow)
            return false;
        U b = p[i];
        if ((a == 224 && b < 160) || (a == 237 && b >= 160) || (a == 240 && b < 144) ||
            (a == 244 && b >= 144))
            return false;
        for (U j = 0; j < follow; ++j)
            if ((p[i++] & 192) != 128)
                return false;
    }
    return true;
}
struct Code {
    U op, a, b, c, d, e;
};
struct Tape {
    const Byte* bytes;
    U size, n, strings, crc;
    U op(U pc) const { return word(bytes, HEADER + pc * WORDS); }
    Code at(U pc) const {
        const Byte* p = bytes + 4 * (HEADER + pc * WORDS);
        return {word(p, 0), word(p, 1), word(p, 2), word(p, 3), word(p, 4), word(p, 5)};
    }
    bool target(U pc) const {
        if (pc >= n)
            return false;
        const auto k = op(pc);
        return k != Op::ITEM && k != Op::TRACK;
    }
    bool id(U k) const { return k >= 2 && k < strings; }
    bool optional(U k) const { return !k || id(k); }
};
bool xy(U x, U y) {
    return signedWord(x) >= -32768 && signedWord(x) <= 32767 && signedWord(y) >= -32768 &&
           signedWord(y) <= 32767;
}
U validate(const Tape& p, U& bad) {
    using namespace Fault;
    U base = HEADER + p.n * WORDS, start = (base + p.strings + 1) * 4;
    if (start > p.size || word(p.bytes, base) != start)
        return FORMAT;
    for (U i = 0; i < p.strings; ++i) {
        U end = word(p.bytes, base + i + 1);
        if (end < start || end > p.size || ((end == start) != (i == 0)) ||
            !utf8(p.bytes + start, end - start))
            return STRING;
        start = end;
    }
    if (start != p.size)
        return FORMAT;
    U pending = 0;
    for (bad = 0; bad < p.n; ++bad) {
        const auto [op, a, b, c, d, e] = p.at(bad);
        if ((op == Op::ITEM) != (pending > 0))
            return INSTRUCTION;
        switch (op) {
        case Op::END:
        case Op::RETURN:
        case Op::BACKLAY:
            if (a | b | c | d | e)
                return OPERAND;
            break;
        case Op::SAY:
            if (!p.optional(a) || !p.id(b) || (c | d | e))
                return OPERAND;
            break;
        case Op::IMAGE:
            if (a >= LAYERS || !p.optional(b) || !xy(c, d) || e > 255)
                return OPERAND;
            break;
        case Op::MOVE:
            if (a >= LAYERS || !xy(b, c) || d > 255 || e > MAX_MS)
                return OPERAND;
            break;
        case Op::PARALLEL: {
            // TRACK is inline data. No label, saved return address or branch
            // may enter it. Require a real continuation after the last track.
            if (a < 2 || a > LAYERS || (b | c | d | e) || a + 1 >= p.n - bad)
                return OPERAND;
            U seen = 0;
            for (U i = 0; i < a; ++i) {
                const Code track = p.at(++bad);
                if (track.op != Op::TRACK)
                    return INSTRUCTION;
                if (track.a >= LAYERS || !xy(track.b, track.c) || track.d > 255 || track.e > MAX_MS ||
                    (seen & (1u << track.a)))
                    return OPERAND;
                seen |= 1u << track.a;
            }
            break;
        }
        case Op::TRANS:
        case Op::WAIT:
            if (a > MAX_MS || (b | c | d | e))
                return OPERAND;
            break;
        case Op::BGM:
            if (!p.optional(a) || b > 100 || c > MAX_MS || (d | e))
                return OPERAND;
            break;
        case Op::SE:
        case Op::VOICE:
            if (!p.id(a) || b > 100 || (c | d | e))
                return OPERAND;
            break;
        case Op::CHOOSE:
            if (!p.optional(a) || b < 1 || b > OPTIONS || c >= VARS || (d | e) || b >= p.n - bad)
                return OPERAND;
            pending = b;
            break;
        case Op::ITEM:
            if (!p.id(a) || (c | d | e))
                return OPERAND;
            if (!p.target(b))
                return TARGET;
            --pending;
            break;
        case Op::JUMP:
        case Op::JZ:
        case Op::JNZ:
        case Op::CALL:
            if (!p.target(a) || (b | c | d | e))
                return TARGET;
            if (op == Op::CALL && !p.target(bad + 1))
                return TARGET;
            break;
        case Op::CONST:
            if (b | c | d | e)
                return OPERAND;
            break;
        case Op::GET:
        case Op::PUT:
            if (a >= VARS || (b | c | d | e))
                return OPERAND;
            break;
        case Op::ALU:
            if (a > Alu::NEG || (b | c | d | e))
                return OPERAND;
            break;
        case Op::RAND:
            if (!a || a > U(maxInt) || (b | c | d | e))
                return OPERAND;
            break;
        case Op::HOST:
            if (!p.id(a) || b >= VARS || (c | d | e))
                return OPERAND;
            break;
        default:
            return INSTRUCTION;
        }
    }
    if (pending)
        return INSTRUCTION;
    const U last = p.op(p.n - 1);
    if (last != Op::END && last != Op::RETURN && last != Op::JUMP && last != Op::ITEM)
        return TARGET;
    bad = 0;
    return OK;
}
struct Layer {
    U id, x, y, opacity;
};
struct Sound {
    U id, volume;
};
struct Entry {
    U pc;
    Sound voice;
};
struct State {
    U phase, pc, rng, depth;
    U vars[VARS], returnPC[DEPTH];
    Layer layers[LAYERS];
    Sound music, voice;
    U fade, musicRev;
};
struct Activity {
    U left, total, fx, arg;
    Layer previous[LAYERS];
    U count, steps;
    Sound effects[EFFECTS];
};
struct History {
    Entry rows[HISTORY];
    U count, next;
    void append(Entry e) {
        rows[next] = e;
        next = (next + 1) % HISTORY;
        if (count < HISTORY)
            ++count;
    }
    U first() const { return (next + HISTORY - count) % HISTORY; }
    Entry at(U i) const { return rows[(first() + i) % HISTORY]; }
    template <class Emit> void spans(Emit emit) const {
        const U start = first();
        const U n = count < HISTORY - start ? count : HISTORY - start;
        if (n)
            emit(rows + start, n);
        if (count > n)
            emit(rows, count - n);
    }
};
struct Machine {
    U ready, token, errorPC;
    Tape p;
    State s;
    Activity a;
    State origin;
    Activity originActivity;
    History h;
    void bump() {
        if (++token == 0)
            ++token;
    }
};
static_assert(alignof(Machine) <= 8);
U compute(U kind, I a, I b, I& result) {
    Wide r = 0;
    switch (kind) {
    case Alu::ADD:
        r = Wide(a) + b;
        break;
    case Alu::SUB:
        r = Wide(a) - b;
        break;
    case Alu::MUL:
        r = Wide(a) * b;
        break;
    case Alu::DIV:
        if (!b || Wide(a) % b)
            return Fault::ARITHMETIC;
        r = Wide(a) / b;
        break;
    case Alu::MOD:
        if (!b)
            return Fault::ARITHMETIC;
        r = Wide(a) % b;
        break;
    case Alu::EQ:
        r = a == b;
        break;
    case Alu::NE:
        r = a != b;
        break;
    case Alu::LT:
        r = a < b;
        break;
    case Alu::LE:
        r = a <= b;
        break;
    case Alu::GT:
        r = a > b;
        break;
    case Alu::GE:
        r = a >= b;
        break;
    case Alu::AND:
        r = a && b;
        break;
    case Alu::OR:
        r = a || b;
        break;
    case Alu::NOT:
        r = !a;
        break;
    case Alu::NEG:
        r = -Wide(a);
        break;
    default:
        return Fault::INSTRUCTION;
    }
    if (r < minInt || r > maxInt)
        return Fault::ARITHMETIC;
    result = I(r);
    return Fault::OK;
}
U randomWord(U& state) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    return state;
}
void copyLayers(Layer* dst, const Layer* src) {
    for (U i = 0; i < LAYERS; ++i)
        dst[i] = src[i];
}
// Run speculatively. Only a completed yield can publish state, effects or history.
U drive(Machine& m, State& s, Activity& a, U pc) {
    I stack[STACK];
    U sp = 0;
    const Tape& p = m.p;
    while (a.steps < FUEL) {
        m.errorPC = pc;
        if (!p.target(pc))
            return Fault::TARGET;
        const auto ins = p.at(pc);
        const U arg = ins.a;
        s.pc = pc++;
        ++a.steps;
        switch (ins.op) {
        case Op::END:
            s.phase = Phase::END;
            break;
        case Op::SAY:
            s.phase = Phase::TEXT;
            break;
        case Op::CHOOSE:
            s.phase = Phase::CHOICE;
            break;
        case Op::HOST:
            if (!sp)
                return Fault::UNDERFLOW;
            a.arg = U(stack[--sp]);
            s.phase = Phase::HOST;
            break;
        case Op::BACKLAY:
            copyLayers(a.previous, s.layers);
            continue;
        case Op::IMAGE:
            s.layers[arg] = {ins.b, ins.c, ins.d, ins.e};
            continue;
        case Op::BGM:
            s.music = {arg, ins.b};
            s.fade = ins.c;
            ++s.musicRev;
            continue;
        case Op::SE:
            if (a.count >= EFFECTS)
                return Fault::LIMIT;
            a.effects[a.count++] = {arg, ins.b};
            continue;
        case Op::VOICE:
            s.voice = {arg, ins.b};
            continue;
        case Op::MOVE:
            copyLayers(a.previous, s.layers);
            s.layers[arg] = {s.layers[arg].id, ins.b, ins.c, ins.d};
            if (!ins.e)
                continue;
            a.left = a.total = ins.e;
            a.fx = Fx::MOVE;
            s.phase = Phase::TIMER;
            break;
        case Op::PARALLEL: {
            if (arg > FUEL - a.steps)
                return Fault::BUDGET;
            a.steps += arg;
            copyLayers(a.previous, s.layers);
            U longest = 0;
            for (U i = 0; i < arg; ++i) {
                const auto track = p.at(pc++);
                auto& l = s.layers[track.a];
                l = {l.id, track.b, track.c, track.d};
                if (track.e > longest)
                    longest = track.e;
            }
            if (!longest)
                continue;
            a.left = a.total = longest;
            a.fx = Fx::PARALLEL;
            s.phase = Phase::TIMER;
            break;
        }
        case Op::TRANS:
        case Op::WAIT:
            if (!arg)
                continue;
            a.left = a.total = arg;
            a.fx = ins.op == Op::TRANS ? Fx::DISSOLVE : Fx::NONE;
            s.phase = Phase::TIMER;
            break;
        case Op::JUMP:
            pc = arg;
            continue;
        case Op::JZ:
        case Op::JNZ:
            if (!sp)
                return Fault::UNDERFLOW;
            if (bool(stack[--sp]) == (ins.op == Op::JNZ))
                pc = arg;
            continue;
        case Op::CALL:
            if (s.depth == DEPTH)
                return Fault::CALL_DEPTH;
            s.returnPC[s.depth++] = pc;
            pc = arg;
            continue;
        case Op::RETURN:
            if (!s.depth)
                return Fault::RETURN;
            pc = s.returnPC[--s.depth];
            s.returnPC[s.depth] = 0;
            continue;
        case Op::CONST:
        case Op::GET:
        case Op::RAND:
            if (sp == STACK)
                return Fault::OVERFLOW;
            if (ins.op == Op::RAND) {
                const U limit = ~0u - (~0u % arg);
                U v = randomWord(s.rng);
                while (v > limit)
                    v = randomWord(s.rng);
                stack[sp++] = I((v - 1) % arg);
            } else
                stack[sp++] = signedWord(ins.op == Op::GET ? s.vars[arg] : arg);
            continue;
        case Op::PUT:
            if (!sp)
                return Fault::UNDERFLOW;
            s.vars[arg] = U(stack[--sp]);
            continue;
        case Op::ALU: {
            const bool unary = arg == Alu::NOT || arg == Alu::NEG;
            if (sp < (unary ? 1u : 2u))
                return Fault::UNDERFLOW;
            const I b = unary ? 0 : stack[--sp];
            const U err = compute(arg, stack[sp - 1], b, stack[sp - 1]);
            if (err)
                return err;
            continue;
        }
        default:
            return Fault::INSTRUCTION;
        }
        return sp ? Fault::STACK : Fault::OK;
    }
    m.errorPC = pc;
    return Fault::BUDGET;
}
U act(Machine& m, U action, I value, U token) {
    if (token != m.token)
        return Fault::STALE;
    const U phase = m.s.phase;
    if (phase == Phase::HOST && action == Action::CANCEL_HOST) {
        m.s = m.origin;
        m.a = m.originActivity;
        m.bump();
        return Fault::OK;
    }
    // Inspect the entire fall-through sequence before mutation. A validated
    // SAY with optional VOICE cannot fail, branch or require rollback.
    if (phase == Phase::TEXT && action == Action::NEXT) {
        const U next = m.s.pc + 1;
        U pc = next;
        Sound voice{};
        if (pc < m.p.n && m.p.op(pc) == Op::VOICE) {
            const auto cmd = m.p.at(pc++);
            voice = {cmd.a, cmd.b};
        }
        if (pc < m.p.n && m.p.op(pc) == Op::SAY) {
            m.s.pc = m.errorPC = pc;
            m.s.voice = voice;
            // Neither the previous layers nor the sound queue is observable
            // on this path. The next transaction takes a fresh layer snapshot.
            m.a.left = m.a.total = m.a.fx = m.a.arg = m.a.count = 0;
            m.a.steps = pc - next + 1;
            m.h.append({pc, voice});
            m.bump();
            return Fault::OK;
        }
    }
    State s = m.s;
    U pc = s.pc + 1;
    if (phase == Phase::TITLE && action == Action::START) {
        s.rng = value ? U(value) : 0xa73218cdu;
        pc = 0;
    } else if (phase == Phase::TEXT && action == Action::NEXT) {
        s.voice = {};
    } else if (phase == Phase::CHOICE && action == Action::PICK) {
        const Code q = m.p.at(s.pc);
        if (U(value) >= q.b)
            return Fault::OPTION;
        s.vars[q.c] = U(value);
        pc = m.p.at(pc + U(value)).b;
        s.voice = {};
    } else if (phase == Phase::TIMER && (action == Action::SKIP || action == Action::TICK)) {
        if (action == Action::TICK) {
            if (value <= 0 || U(value) > MAX_MS)
                return Fault::OPERAND;
            if (U(value) < m.a.left) {
                m.a.left -= U(value);
                m.a.count = m.a.steps = 0;
                m.bump();
                return Fault::OK;
            }
        }
        if (m.a.fx == Fx::PARALLEL)
            pc += m.p.at(s.pc).a;
    } else if (phase == Phase::HOST && action == Action::REPLY) {
        s.vars[m.p.at(s.pc).b] = U(value);
    } else
        return Fault::ORDER;
    Activity a{};
    if (phase == Phase::HOST) {
        // Replies resume the same transaction, including fuel, sound cues
        // and the pre-transition image. No intermediate frame is displayed.
        a = m.a;
        a.arg = 0;
    } else
        copyLayers(a.previous, s.layers);
    const U err = drive(m, s, a, pc);
    if (err)
        return err;
    if (s.phase == Phase::HOST && phase != Phase::HOST) {
        m.origin = m.s;
        m.originActivity = m.a;
    }
    m.s = s;
    m.a = a;
    if (s.phase == Phase::TEXT)
        m.h.append({s.pc, s.voice});
    m.bump();
    return Fault::OK;
}
void layerWords(U* o, Layer l) {
    o[0] = l.id;
    o[1] = l.x;
    o[2] = l.y;
    o[3] = l.opacity;
}
U between(U a, U b, U mix) {
    const Wide x = signedWord(a);
    return U(x + ((signedWord(b) - x) * mix) / 65535);
}
U fraction(U elapsed, U duration) {
    if (elapsed >= duration)
        return 65535;
    const U t = U(Wide(elapsed) * 65535 / duration);
    return U(Wide(t) * t * (3 * 65535 - 2 * t) / (65535ll * 65535));
}
Layer interpolate(Layer old, Layer current, U mix) {
    return {current.id, between(old.x, current.x, mix), between(old.y, current.y, mix),
            between(old.opacity, current.opacity, mix)};
}
void makeView(const Machine& m, U* out) {
    const State& s = m.s;
    const Activity& a = m.a;
    static_assert(sizeof(Layer) == 4 * sizeof(U) && View::LAYERS + 4 * LAYERS == View::PREVIOUS);
    // Initialize just the optional fields. All other words are set below.
    out[View::NAME] = out[View::TEXT] = out[View::COUNT] = 0;
    out[View::HOST] = out[View::ARG] = out[View::MOVING] = 0;
    static constexpr U zeros[View::VARS - View::PREVIOUS]{};
    copyBytes(out + View::OPTIONS, zeros, (View::LAYERS - View::OPTIONS) * sizeof(U));
    copyBytes(out + View::PREVIOUS, zeros, sizeof zeros);
    copyBytes(out + View::LAYERS, s.layers, sizeof s.layers);
    copyBytes(out + View::VARS, s.vars, sizeof s.vars);
    out[View::PHASE] = s.phase;
    out[View::TOKEN] = m.token;
    out[View::PC] = s.pc;
    out[View::REMAIN] = a.left;
    out[View::DURATION] = a.total;
    out[View::FX] = a.fx;
    const U elapsed = a.total - a.left;
    const U mix = fraction(elapsed, a.total);
    out[View::MIX] = mix;
    const Code cmd = m.p.at(s.pc);
    if (s.phase == Phase::TEXT) {
        out[View::NAME] = cmd.a;
        out[View::TEXT] = cmd.b;
    } else if (s.phase == Phase::CHOICE) {
        out[View::TEXT] = cmd.a;
        out[View::COUNT] = cmd.b;
        for (U i = 0; i < cmd.b; ++i)
            out[View::OPTIONS + i] = m.p.at(s.pc + 1 + i).a;
    } else if (s.phase == Phase::HOST) {
        out[View::HOST] = cmd.a;
        out[View::ARG] = a.arg;
    }
    out[View::MUSIC] = s.music.id;
    out[View::LEVEL] = s.music.volume;
    out[View::FADE] = s.fade;
    out[View::MUSIC_REV] = s.musicRev;
    out[View::VOICE] = s.voice.id;
    out[View::VOICE_LEVEL] = s.voice.volume;
    out[View::HISTORY] = m.h.count;
    out[View::SFX_COUNT] = a.count;
    out[View::STEPS] = a.steps;
    out[View::RNG] = s.rng;
    out[View::DEPTH] = s.depth;
    // The full current scene is already in place. Override only moving layers.
    if (a.fx == Fx::MOVE) {
        const U i = cmd.a;
        const Layer old = a.previous[i], current = s.layers[i];
        out[View::MOVING] = i;
        layerWords(out + View::DEST, current);
        layerWords(out + View::PREVIOUS + 4 * i, old);
        layerWords(out + View::LAYERS + 4 * i, interpolate(old, current, mix));
    } else if (a.fx == Fx::DISSOLVE) {
        copyBytes(out + View::PREVIOUS, a.previous, sizeof a.previous);
    }
    if (a.fx == Fx::PARALLEL) {
        // End points and durations are already on the immutable tape. Keep
        // the 184-word view and the serialized stable-state format intact.
        for (U i = 1; i <= cmd.a; ++i) {
            const auto track = m.p.at(s.pc + i);
            const U k = track.a;
            const Layer old = a.previous[k];
            layerWords(out + View::PREVIOUS + 4 * k, old);
            layerWords(
                out + View::LAYERS + 4 * k,
                interpolate(old, s.layers[k], track.e == a.total ? mix : fraction(elapsed, track.e)));
        }
    }
    for (U i = 0; i < a.count; ++i) {
        out[View::EFFECTS + i * 2] = a.effects[i].id;
        out[View::EFFECTS + i * 2 + 1] = a.effects[i].volume;
    }
}
// The snapshot is an explicit little-endian record. No pointers, ABI padding,
// pending callbacks, host objects or uncommitted changes are serialized.
constexpr U saveWords = 6 + 4 + VARS + DEPTH + 4 * LAYERS + 6 + 1 + 3 * HISTORY;
U capture(const Machine& m, Byte* out, U bytes) {
    const State& s = m.s;
    if (bytes != 4 * saveWords || !out)
        return Fault::SAVE_FORMAT;
    if (s.phase != Phase::TEXT && s.phase != Phase::CHOICE)
        return Fault::UNSAFE;
    U w = 0;
    auto add = [&](U v) { put(out, w++, v); };
    add(SAVE);
    add(ABI);
    add(bytes);
    add(m.p.crc);
    add(m.p.size);
    add(0);
    add(s.phase);
    add(s.pc);
    add(s.rng);
    add(s.depth);
    for (U v : s.vars)
        add(v);
    for (U v : s.returnPC)
        add(v);
    for (auto l : s.layers) {
        add(l.id);
        add(l.x);
        add(l.y);
        add(l.opacity);
    }
    add(s.music.id);
    add(s.music.volume);
    add(s.fade);
    add(s.musicRev);
    add(s.voice.id);
    add(s.voice.volume);
    add(m.h.count);
    m.h.spans([&](const Entry* rows, U n) {
#if defined(_WIN32) || defined(__wasm__) ||                                                                \
    (defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__)
        static_assert(sizeof(Entry) == 3 * sizeof(U));
        copyBytes(out + 4 * w, rows, n * sizeof(Entry));
        w += 3 * n;
#else
        for (U i = 0; i < n; ++i) {
            add(rows[i].pc);
            add(rows[i].voice.id);
            add(rows[i].voice.volume);
        }
#endif
    });
    while (w < saveWords)
        add(0);
    put(out, 5, checksum(out, bytes));
    return Fault::OK;
}
U decode(const Tape& p, const Byte* data, U bytes, State& s, History& h) {
    using namespace Fault;
    if (!data || bytes != 4 * saveWords || word(data, 0) != Size::SAVE || word(data, 1) != ABI ||
        word(data, 2) != bytes)
        return SAVE_FORMAT;
    if (word(data, 5) != checksum(data, bytes))
        return INTEGRITY;
    if (word(data, 3) != p.crc || word(data, 4) != p.size)
        return SAVE_SCOPE;
    U i = 6;
    auto take = [&]() { return word(data, i++); };
    s.phase = take();
    s.pc = take();
    s.rng = take();
    s.depth = take();
    if (!s.rng || s.depth > DEPTH || !p.target(s.pc))
        return SAVE_STATE;
    if (!((s.phase == Phase::TEXT && p.op(s.pc) == Op::SAY) ||
          (s.phase == Phase::CHOICE && p.op(s.pc) == Op::CHOOSE)))
        return SAVE_STATE;
    for (U& v : s.vars)
        v = take();
    for (U j = 0; j < DEPTH; ++j) {
        U r = take();
        if (j < s.depth ? (!r || !p.target(r) || p.op(r - 1) != Op::CALL) : r != 0)
            return SAVE_STATE;
        s.returnPC[j] = r;
    }
    for (auto& l : s.layers) {
        l = {take(), take(), take(), take()};
        if (!p.optional(l.id) || !xy(l.x, l.y) || l.opacity > 255)
            return SAVE_STATE;
    }
    s.music = {take(), take()};
    s.fade = take();
    s.musicRev = take();
    s.voice = {take(), take()};
    auto validSound = [&](Sound sound) { return p.optional(sound.id) && sound.volume <= 100; };
    if (!validSound(s.music) || !validSound(s.voice) || s.fade > MAX_MS)
        return SAVE_STATE;
    const U count = take();
    if (count > HISTORY)
        return SAVE_STATE;
    for (U j = 0; j < HISTORY; ++j) {
        Entry e{take(), {take(), take()}};
        if (j >= count) {
            if (e.pc || e.voice.id || e.voice.volume)
                return SAVE_STATE;
            continue;
        }
        if (!p.target(e.pc) || p.op(e.pc) != Op::SAY || !validSound(e.voice))
            return SAVE_STATE;
        h.append(e);
    }
    if (s.phase == Phase::TEXT) {
        if (!count)
            return SAVE_STATE;
        Entry e = h.at(count - 1);
        if (e.pc != s.pc || e.voice.id != s.voice.id || e.voice.volume != s.voice.volume)
            return SAVE_STATE;
    }
    return OK;
}
inline bool ready(const Machine* m) { return m && m->ready == readyMark; }
} // namespace

extern "C" {
U vn_size(void) { return sizeof(Machine); }
U vn_save_size(void) { return 4 * saveWords; }
U vn_open(void* buf, const void* data, U len) {
    if (!buf || reinterpret_cast<Address>(buf) % alignof(Machine))
        return Fault::UNAVAILABLE;
    auto* m = new (buf) Machine{};
    auto* b = static_cast<const Byte*>(data);
    if (!b || len < 4 * HEADER || word(b, 0) != PROGRAM || word(b, 2) != len || word(b, 6) || word(b, 7))
        return Fault::FORMAT;
    if (word(b, 1) != ABI)
        return Fault::VERSION;
    m->p = {b, len, word(b, 3), word(b, 4), word(b, 5)};
    const Tape& p = m->p;
    if (len > MAX_PROGRAM || p.n < 1 || p.n > MAX_OPS || p.strings < 2 || p.strings > MAX_STRINGS)
        return Fault::LIMIT;
    if (p.crc != checksum(b, len))
        return Fault::INTEGRITY;
    const U status = validate(p, m->errorPC);
    if (status)
        return status;
    m->ready = readyMark;
    m->token = 1;
    return Fault::OK;
}
U vn_event(void* ptr, U action, I value, U token) {
    auto* m = static_cast<Machine*>(ptr);
    return ready(m) ? act(*m, action, value, token) : Fault::UNAVAILABLE;
}
U vn_view(const void* ptr, U* out, U words) {
    auto* m = static_cast<const Machine*>(ptr);
    if (!ready(m) || !out || words < VIEW)
        return Fault::UNAVAILABLE;
    makeView(*m, out);
    return Fault::OK;
}
U vn_history(const void* ptr, U* out, U words) {
    auto* m = static_cast<const Machine*>(ptr);
    if (!ready(m) || !out || words < m->h.count * 4)
        return Fault::UNAVAILABLE;
    m->h.spans([&](const Entry* rows, U n) {
        for (U i = 0; i < n; ++i) {
            const auto line = m->p.at(rows[i].pc);
            *out++ = line.a;
            *out++ = line.b;
            *out++ = rows[i].voice.id;
            *out++ = rows[i].voice.volume;
        }
    });
    return Fault::OK;
}
U vn_save(const void* ptr, void* out, U bytes) {
    auto* m = static_cast<const Machine*>(ptr);
    return ready(m) ? capture(*m, static_cast<Byte*>(out), bytes) : Fault::UNAVAILABLE;
}
U vn_validate_save(const void* ptr, const void* data, U bytes) {
    const auto* m = static_cast<const Machine*>(ptr);
    if (!ready(m))
        return Fault::UNAVAILABLE;
    State s{};
    History h{};
    return decode(m->p, static_cast<const Byte*>(data), bytes, s, h);
}
U vn_restore(void* ptr, const void* data, U bytes) {
    auto* m = static_cast<Machine*>(ptr);
    if (!ready(m))
        return Fault::UNAVAILABLE;
    State s{};
    History h{};
    const U code = decode(m->p, static_cast<const Byte*>(data), bytes, s, h);
    if (code)
        return code;
    m->h = h;
    m->s = s;
    m->a = {};
    m->errorPC = s.pc;
    m->bump();
    return Fault::OK;
}
U vn_error_pc(const void* ptr) { return ptr ? static_cast<const Machine*>(ptr)->errorPC : 0; }
}
