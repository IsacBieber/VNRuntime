#include "vn_slide.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdint>
#include <cstring>
#include <random>
#include <vector>

using namespace vnr::slide;
using Window = std::array<Byte, window>;
using Bytes = std::vector<Byte>;

static void valid(const Bytes& packed, const Bytes& expected, unsigned start, const Window& prior,
                  const Window& after, unsigned end) {
    unsigned at = start;
    Window ring = prior;
    Bytes out(expected.size() + 2, 0x6b);
    assert(decode(out.data() + 1, expected.size(), packed.data(), packed.size(), ring.data(), at));
    assert(std::equal(expected.begin(), expected.end(), out.begin() + 1));
    assert(out.front() == 0x6b && out.back() == 0x6b);
    assert(at == end && ring == after);
}
static void invalid(const Bytes& packed, unsigned n, unsigned at = 0) {
    Bytes out(n + 2, 0x6b);
    Window ring{};
    ring.fill(19);
    auto prior = ring;
    unsigned start = at;
    assert(!decode(out.data() + 1, n, packed.data(), packed.size(), ring.data(), at));
    assert(out.front() == 0x6b && out.back() == 0x6b);
    assert(ring == prior && at == start);
}

int main() {
    invalid({}, 1);
    invalid({0}, 1);
    invalid({0, 9}, 2);
    invalid({0, 8, 3}, 1);
    invalid({1, 17}, 3);
    invalid({1, 17, 0xf0}, 18);
    invalid({1, 17, 0xf0, 255}, 272);
    invalid({0, 9}, 1, 4096);
    invalid({0, 9}, 0);
    invalid({0, 1, 2, 3, 4, 5, 6, 7, 8, 0}, 8);
    invalid({0, 1, 2, 3, 4, 5, 6, 7, 8}, 7);

    // Encode tokens independently, maintaining the reference dictionary one
    // byte at a time, including reads of bytes just written by this token.
    std::mt19937 rng(379133);
    Window history{};
    for (auto& b : history)
        b = Byte(rng());
    unsigned at = 4093;
    for (int block = 0; block < 1024; ++block) {
        const Window before = history;
        const unsigned start = at;
        Bytes packed, reference;
        auto append = [&](Byte b) {
            reference.push_back(b);
            history[at] = b;
            at = (at + 1) % window;
        };
        int tokens = 1 + int(rng() % 95);
        for (int i = 0; i < tokens; i += 8) {
            auto loc = packed.size();
            packed.push_back(0);
            for (int j = 0; i + j < tokens && j < 8; ++j) {
                if (block % 17 == 0 || rng() % 3 == 0) {
                    packed.push_back(Byte(rng()));
                    append(packed.back());
                    continue;
                }
                const unsigned length = 3 + rng() % 271;
                const unsigned distance = rng() % 2 ? 1 + rng() % 21 : 1 + rng() % window;
                unsigned pos = (at + window - distance) % window;
                const unsigned code = pos + (std::min(length - 3, 15u) << 12);
                packed[loc] |= Byte(1u << j);
                packed.push_back(Byte(code));
                packed.push_back(Byte(code >> 8));
                if (length >= 18)
                    packed.push_back(Byte(length - 18));
                for (unsigned k = 0; k < length; ++k) {
                    append(history[pos]);
                    pos = (pos + 1) % window;
                }
            }
        }
        valid(packed, reference, start, before, history, at);
        invalid(packed, unsigned(reference.size() - 1), start);
        invalid(packed, unsigned(reference.size() + 1), start);
        packed.pop_back();
        invalid(packed, unsigned(reference.size()), start);
    }
}
