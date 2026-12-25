// Synthetic tape with and without voice commands. No files, decoding or I/O.
// Build with the identical source against both revisions of core/vn.cpp.
#include "vn.h"
#include "contract.h"
#include <array>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <vector>
namespace {
using Bytes = std::vector<unsigned char>;
using Clock = std::chrono::steady_clock;
void check(unsigned code) {
    if (code)
        throw std::runtime_error("unexpected VM result");
}
Bytes program(unsigned lines, bool voiced) {
    const unsigned n = lines + (voiced ? (lines + 6) / 7 : 0) + 1, strings = lines + 2;
    const unsigned index = Size::HEADER + n * Size::WORDS, base = 4 * (index + strings + 1);
    Bytes b(base + 1 + 6 * lines);
    auto word = [&](unsigned pos, unsigned value) {
        for (unsigned i = 0; i < 4; i++)
            b[4 * pos + i] = static_cast<unsigned char>(value >> (8 * i));
    };
    word(0, Size::PROGRAM);
    word(1, Size::ABI);
    word(2, unsigned(b.size()));
    word(3, n);
    word(4, strings);
    word(index, base);
    word(index + 1, base);
    b[base] = 'p';
    unsigned pc = Size::HEADER;
    for (unsigned i = 0; i < lines; i++) {
        if (voiced && i % 7 == 0) {
            word(pc, Op::VOICE);
            word(pc + 1, i + 2);
            word(pc + 2, i % 101);
            pc += Size::WORDS;
        }
        word(pc, Op::SAY);
        word(pc + 2, i + 2);
        pc += Size::WORDS;
        unsigned p = base + 1 + 6 * i, value = i;
        word(index + 2 + i, p);
        for (int j = 5; j >= 0; j--) {
            b[p + j] = '0' + value % 10;
            value /= 10;
        }
    }
    word(index + strings, unsigned(b.size()));
    word(pc, Op::JUMP);
    unsigned table[256];
    for (unsigned i = 0; i < 256; i++) {
        unsigned c = i;
        for (int j = 0; j < 8; j++)
            c = (c >> 1) ^ ((c & 1) ? 0xedb88320U : 0);
        table[i] = c;
    }
    unsigned c = ~0U;
    for (unsigned i = 0; i < b.size(); i++)
        if (i < 20 || i >= 24)
            c = (c >> 8) ^ table[(c ^ b[i]) & 255];
    word(5, ~c);
    return b;
}
template <class F> void measure(const char* name, int count, int passes, F fn) {
    auto expected = fn(count);
    for (int i = 0; i < passes; i++) {
        auto start = Clock::now();
        auto result = fn(count);
        auto dt = std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count();
        if (result != expected)
            throw std::runtime_error(name);
        std::printf("%s %d %llu %lld\n", name, count, (unsigned long long)result, (long long)dt);
    }
}
void run(int passes) {
    std::vector<unsigned long long> memory((vn_size() + 7) / 8);
    auto* m = memory.data();
    const auto book = program(100000, true), story = program(2000, false), dialogue = program(2000, true);
    std::array<unsigned, Size::VIEW> frame{};
    std::array<unsigned, Size::HISTORY * 4> history{};
    Bytes data(vn_save_size() + 1);
    auto* save = data.data() + 1; // unaligned on purpose
    const unsigned bytes = vn_save_size();
    auto view = [&] { check(vn_view(m, frame.data(), frame.size())); };
    auto start = [&](const Bytes& tape) {
        check(vn_open(m, tape.data(), unsigned(tape.size())));
        check(vn_event(m, Action::START, 7, 1));
    };
    measure("open100k", 1, passes, [&](int n) {
        while (n--)
            start(book);
        view();
        return frame[View::TEXT];
    });
    for (bool voice : {false, true}) {
        measure(voice ? "voiceNext" : "textNext", 120000, passes, [&](int n) {
            start(voice ? dialogue : story);
            unsigned token = 2;
            while (n--)
                check(vn_event(m, Action::NEXT, 0, token++));
            view();
            return frame[View::TOKEN] + frame[View::HISTORY] + frame[View::STEPS] + frame[View::TEXT];
        });
    }
    measure("view", 120000, passes, [&](int n) {
        unsigned sum = 0;
        while (n--) {
            view();
            sum += frame[View::TEXT];
        }
        return sum;
    });
    measure("nextView", 80000, passes, [&](int n) {
        start(dialogue);
        unsigned sum = 0, token = 2;
        while (n--) {
            check(vn_event(m, Action::NEXT, 0, token++));
            view();
            sum += frame[View::TEXT] + frame[View::STEPS] + frame[View::VOICE];
        }
        return sum;
    });
    measure("history256", 5000, passes, [&](int n) {
        unsigned sum = 0;
        while (n--) {
            check(vn_history(m, history.data(), history.size()));
            sum += history[(n % Size::HISTORY) * 4 + 1];
        }
        return sum;
    });
    measure("save256", 500, passes, [&](int n) {
        while (n--)
            check(vn_save(m, save, bytes));
        unsigned sum = 0;
        for (unsigned i = 0; i < bytes; i++)
            sum = sum * 31 + save[i];
        return sum;
    });
    measure("load256", 500, passes, [&](int n) {
        while (n--)
            check(vn_restore(m, save, bytes));
        view();
        return frame[View::HISTORY] + frame[View::TEXT];
    });
}
} // namespace
int main(int argc, char** argv) {
    int passes = argc > 1 ? std::atoi(argv[1]) : 3;
    if (passes < 1 || passes > 200)
        return 2;
    run(passes);
}
