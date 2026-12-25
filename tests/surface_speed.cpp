// CPU staging plus a row-for-row sink. No GPU or video memory assumptions.
#include "vn_surface.h"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <string>
namespace {
using namespace vnr;
using Clock = std::chrono::steady_clock;
constexpr int w = 1920, h = 1080, stride = w * 4;
constexpr Rect view{0, 0, w, h};
using Frame = std::vector<Byte>;
struct Bench {
    Frame a, b, presented;
    Surface buffer;
    bool reverse = false;
    Bench() : a(stride * h), presented(a.size()) {
        for (int i = 0; i < stride * h; i++)
            a[i] = Byte(i * 31 + i / 1027);
        b = a;
        if (!buffer.resize(w, h))
            throw std::runtime_error("resize");
    }
    void patch(Rect r) {
        for (int y = r.y0; y < r.y1; y++)
            for (int x = r.x0; x < r.x1; x++)
                b[y * stride + 4 * x + 3] ^= 137; // alpha-only, visible to all comparisons
    }
    Stats submit(const Frame& src) {
        auto ptr = src.data() + (reverse ? (h - 1) * stride : 0);
        buffer.push(view, ptr, reverse ? -stride : stride, true, [](Rows r, bool) { r.copy(); });
        return buffer.commit([&](Rect r, const Byte* pixels, int pitch) {
            Rows{pixels, presented.data() + r.y0 * stride + r.x0 * 4, r.x1 - r.x0, r.y1 - r.y0, pitch,
                 stride}
                .copy();
        });
    }
    void verify(const Frame& src) const {
        for (int y = 0; y < h; y++) {
            if (std::memcmp(src.data() + (reverse ? h - 1 - y : y) * stride, presented.data() + y * stride,
                            stride))
                throw std::runtime_error("pixel mismatch");
        }
    }
    void run(const char* label, int n, int passes) {
        for (int i = 0; i < 2; i++) {
            const auto& src = (i & 1) ? a : b;
            submit(src);
            verify(src);
        }
        auto details = submit(b);
        verify(b);
        if (!passes) {
            std::printf("%s %lld %lld %lld %d %d\n", label, details.received, details.copied,
                        details.submitted, details.writes, details.calls);
        } else {
            for (int pass = 0; pass < passes; pass++) {
                submit(a);
                auto start = Clock::now();
                for (int i = 0; i < n; i++)
                    submit((i & 1) ? a : b);
                auto dt =
                    std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count();
                verify(a);
                unsigned hash = 0;
                for (auto value : presented)
                    hash = hash * 33 + value;
                std::printf("%s %d %u %lld\n", label, n, hash, (long long)dt);
            }
        }
        b = a;
        reverse = false;
    }
};
} // namespace
int main(int argc, char** argv) {
    int passes = argc > 1 ? std::atoi(argv[1]) : 2;
    if (passes < 0 || passes > 200)
        return 2;
    Bench bench;
    bench.run("unchanged", 6, passes);
    bench.patch({326, 894, 359, 935});
    bench.run("glyph", 6, passes);
    bench.patch({28, 28, 164, 96});
    bench.patch({1632, 966, 1862, 1036});
    bench.run("twoCorners", 6, passes);
    bench.patch({52, 812, 172, 944});
    bench.patch({1690, 822, 1838, 930});
    bench.run("twoColumns", 6, passes);
    bench.patch({310, 32, 1610, 110});
    bench.patch({210, 920, 1710, 1020});
    bench.run("twoRows", 6, passes);
    for (int row = 0; row < 3; row++) {
        for (int col = 0; col < 3; col++)
            bench.patch({50 + col * 830, 75 + row * 410, 102 + col * 830, 130 + row * 410});
    }
    bench.reverse = true;
    bench.run("nineReverse", 6, passes);
    bench.patch({410, 131, 1402, 890});
    bench.run("portrait", 6, passes);
    bench.patch(view);
    bench.run("transition", 6, passes);
}
