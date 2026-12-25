#include "vn_surface.h"
#include "vn_alpha.h"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <random>

namespace {
using namespace vnr;
using Word = std::uint32_t;
using Data = std::vector<Word>;
Word pixel(Word d, Word s, bool keep) {
    Word out = keep ? (d & 0xff000000u) : 0;
    for (unsigned offset = 0; offset < 24; offset += 8) {
        int dest = (d >> offset) & 255, src = (s >> offset) & 255, alpha = s >> 24;
        int diff = (src - dest) * alpha;
        out |= Word(dest + (diff < 0 ? (diff - 255) : diff) / 256) << offset;
    }
    return out;
}
template <bool hold> int blends() {
    std::mt19937 rnd(83);
    int matched = 0;
    for (int n = 0; n <= 267; n++) {
        for (int offset = 0; offset < 8; offset++) {
            Data a(n + 20), b(n + 20);
            for (auto& v : a)
                v = rnd();
            for (auto& v : b)
                v = rnd();
            for (int i = 0; i < n; i += 5) {
                auto& v = b[7 - offset + i];
                v = (v & 0xffffffu) | ((i & 1) ? 0xff000000u : 0);
            }
            Data out(a.size(), 1234), old = a, src = b, expected = out;
            for (int i = 0; i < n; i++) {
                auto value = pixel(a[offset + i], b[7 - offset + i], hold);
                expected[2 + i] = value;
                old[offset + i] = value;
                src[7 - offset + i] = value;
            }
            overSpan<hold>(out.data() + 2, a.data() + offset, b.data() + 7 - offset, n);
            assert(out == expected);
            Data selfA = a, selfB = b;
            overSpan<hold>(selfA.data() + offset, selfA.data() + offset, b.data() + 7 - offset, n);
            overSpan<hold>(selfB.data() + 7 - offset, a.data() + offset, selfB.data() + 7 - offset, n);
            assert(old == selfA && src == selfB);
            matched += 3 * n;
        }
    }
    overSpan<hold>(nullptr, nullptr, nullptr, 0);
    return matched;
}
void sparse() {
    constexpr int width = 1599, height = 871, pitch = width * 4 + 7;
    constexpr Rect all{0, 0, width, height};
    Surface s;
    assert(s.resize(width, height));
    auto copy = [](Rows r, bool plain) {
        assert(plain);
        r.copy();
    };
    std::vector<Byte> pixels(height * pitch + 7, 0xa9);
    std::vector<Byte> gpu(height * pitch + 7, 0xa9);
    auto* image = pixels.data() + 3 + (height - 1) * pitch;
    int hits = 0;
    auto sink = [&](Rect r, const Byte* data, int stride) {
        assert(all.contains(r) && !r.empty());
        for (int y = r.y0; y < r.y1; y++)
            std::memcpy(gpu.data() + 3 + (height - 1 - y) * pitch + r.x0 * 4, data + (y - r.y0) * stride,
                        (r.x1 - r.x0) * 4);
        ++hits;
    };
    auto flush = [&] {
        auto bytes = s.push(all, image, -pitch, true, copy);
        auto report = s.commit(sink);
        assert(gpu == pixels && bytes == report.copied && s.synchronized());
        return report;
    };
    assert(!s.push(all, image, 0, true, copy));
    assert(!s.push(all, image, 4 - width * 4, true, copy));
    assert(!s.push(all, image, 4 * width - 1, true, copy));
    assert(!s.push({-1, 0, 1, 1}, image, 0, true, copy));
    assert(!s.pending().received);
    assert(flush().copied == all.area());
    assert(flush().calls == 0);
    image[3] ^= 1;
    image[-(height - 1) * pitch + width * 4 - 1] ^= 1;
    auto remote = flush();
    assert(remote.calls == 2 && remote.submitted <= 32);
    for (int i = 0; i < 2; i++) {
        image[3] ^= 4;
        image[-(height - 1) * pitch + width * 4 - 1] ^= 8;
        s.push(all, image, -pitch, true, copy);
        image[3] ^= 2;
        s.push({0, 0, 3, 1}, image, 0, true, copy);
        if (!i) {
            s.discard();
            assert(!s.synchronized() && flush().copied == all.area());
        } else {
            s.commit(sink);
            assert(gpu == pixels);
        }
    }
    // Tiny islands, diagonal runs, alternating odd-width gaps, plan overflow,
    // partial updates at a non-zero origin and forced full resynchronization.
    std::mt19937 rnd(59326);
    for (int i = 0; i < 159; i++) {
        int x0 = int(rnd() % 73), y0 = int(rnd() % 31);
        Rect inner{x0, y0, width - 11, height - 7};
        for (int j = 0; j < (i % 61) + 1; j++) {
            int row = int(rnd() % (inner.y1 - y0)), col = int(rnd() % (inner.x1 - x0));
            image[-(y0 + row) * pitch + (x0 + col) * 4 + int(rnd() % 4)] ^= 0x89;
        }
        auto* src = image - y0 * pitch + x0 * 4;
        auto area = s.push(inner, src, -pitch, true, copy);
        auto st = s.commit(sink);
        assert(area == st.copied && st.calls <= 16 && gpu == pixels);
        if (i % 23 == 8) {
            s.invalidate();
            assert(flush().submitted == all.area());
        }
    }
    assert(hits > 0);
}
} // namespace
int main() {
    auto pixels = blends<true>() + blends<false>();
    sparse();
    std::printf("matched %d blended pixels, 159 sparse batches, aliases, cancellation and bad pitch\n",
                pixels);
}
