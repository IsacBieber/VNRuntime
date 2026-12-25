#include "vn_buffer_age.h"
#include <array>
#include <cassert>
#include <cstdint>
#include <limits>

namespace {
using History = vnr::BufferHistory;
using Surface = History::Surface;
using Kind = History::Kind;
using Damage = History::Damage;
using Rect = History::Rect;

void boundaries() {
    History h;
    int x = 0, y = 0;
    Surface s{&x, 1, 800, 600, true};
    const auto none = Damage::unchanged();
    const auto a = Damage::region({3, 4, 9, 10});
    const auto b = Damage::region({7, 1, 300, 44});
    auto frame = [&](unsigned age, Damage delta) {
        const auto r = h.begin(s, age, delta);
        h.presented(true);
        return r;
    };
    auto same = [](Damage u, Damage v) {
        return u.kind == v.kind && u.bounds.contains(v.bounds) && v.bounds.contains(u.bounds);
    };
    assert(frame(1, a).kind == Kind::Full);
    assert(frame(2, a).kind == Kind::Full);
    assert(same(frame(2, b), Damage::region({3, 1, 300, 44})));
    assert(same(frame(2, none), b));
    assert(frame(2, none).kind == Kind::Unchanged);
    assert(frame(4, a).bounds.contains(b.bounds));
    assert(frame(1, {}).kind == Kind::Full);
    assert(frame(2, none).kind == Kind::Full);
    assert(frame(1, none).kind == Kind::Unchanged);
    assert(frame(0, a).kind == Kind::Full);
    assert(same(frame(2, none), a)); // recover after an unknown acquired buffer
    assert(frame(History::limit + 1, a).kind == Kind::Full);
    assert(frame(std::numeric_limits<unsigned>::max(), none).kind == Kind::Full);
    assert(frame(1, Damage::region({})).kind == Kind::Full);
    assert(frame(1, Damage::region({-1, 0, 1, 2})).kind == Kind::Full);
    assert(frame(1, Damage::region({0, 0, 800, 600})).kind == Kind::Full);
    assert(frame(1, {Kind::Unchanged, a.bounds}).kind == Kind::Full);
    assert(frame(1, Damage::region({0, 0, 800, 601})).kind == Kind::Full);
    assert(same(frame(1, b), b));
    s.owned = false;
    assert(frame(1, none).kind == Kind::Full);
    s.owned = true;
    assert(frame(1, none).kind == Kind::Full);
    assert(same(frame(1, a), a));
    ++s.generation;
    assert(frame(1, a).kind == Kind::Full);
    s.identity = &y;
    assert(frame(1, a).kind == Kind::Full);
    ++s.width;
    assert(frame(1, b).kind == Kind::Full);
    h.begin(s, 1, none); // abandoned work
    assert(frame(1, b).kind == Kind::Full);
    h.begin(s, 1, b);
    h.presented(false);
    assert(frame(1, none).kind == Kind::Full);
    h.invalidate();
    assert(frame(1, none).kind == Kind::Full);
    h.presented(true); // duplicate commit
    assert(frame(1, none).kind == Kind::Full);
    s.width = 0;
    assert(frame(1, b).kind == Kind::Full);
    s.width = s.height = 65536;
    assert(frame(1, b).kind == Kind::Full);
    assert(same(frame(1, a), a));
    s.width = 65537;
    assert(frame(1, b).kind == Kind::Full);
}

// Real pixel contents in small artificial back buffers. The oracle paints
// every change immediately, including when the host loses or drops a buffer.
void permutations() {
    constexpr unsigned w = 37, h = 19;
    constexpr Rect full{0, 0, w, h};
    using Pixels = std::array<std::uint32_t, w * h>;
    std::uint32_t seed = 111;
    auto next = [&] {
        seed = seed * 1664525u + 1013904223u;
        return seed;
    };
    auto region = [&](Rect box, auto work) {
        assert(full.contains(box) && !box.empty());
        for (int y = box.y0; y < box.y1; ++y)
            for (int x = box.x0; x < box.x1; ++x)
                work(unsigned(y) * w + unsigned(x));
    };
    History history;
    Pixels image{};
    std::array<Pixels, 7> buffers{};
    std::array<unsigned, 7> seen{};
    Surface s{&history, 0, w, h, true};
    unsigned done = 0, reduced = 0, skipped = 0, high = 0;
    for (unsigned t = 1; t <= 42000; ++t) {
        const unsigned slot = (next() >> 8) % ((t / 768) % 7 + 1);
        auto& prior = seen[slot];
        auto& buffer = buffers[slot];
        if (t % 57 == 0) {
            prior = 0;
            buffer.fill(t);
        }
        if (t % 79 == 0) {
            ++s.generation;
            image.fill(next());
        }
        s.owned = t % 149 != 0;
        const unsigned age = prior ? done + 1 - prior : 0;
        high += age > History::limit;
        auto delta = Damage::unchanged();
        if (t % 11 == 0) {
            image.fill(t);
            delta = {};
        } else if ((next() >> 16) % 5) {
            const int x = int(next() % (w - 3)), y = int(next() % (h - 2));
            delta = Damage::region({x, y, x + 3, y + 2});
            region(delta.bounds, [&](unsigned i) { image[i] = next(); });
        }
        const auto draw = history.begin(s, age, delta);
        if (age == 0 || age > History::limit || !s.owned)
            assert(draw.kind == Kind::Full);
        if (draw.kind == Kind::Unchanged)
            ++skipped;
        else {
            reduced += draw.kind == Kind::Region;
            const auto clip = draw.kind == Kind::Full ? full : draw.bounds;
            region(clip, [&](unsigned i) { buffer[i] = image[i]; });
        }
        assert(image == buffer);
        if (t % 107 == 0) {
            history.presented(false);
            buffer.fill(next());
            prior = 0;
        } else {
            history.presented(true);
            prior = ++done;
        }
    }
    assert(reduced > 10000 && skipped > 1000 && high > 1000);
}
} // namespace

int main() {
    boundaries();
    permutations();
}
