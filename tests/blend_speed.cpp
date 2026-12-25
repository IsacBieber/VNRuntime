// Generate krkr_hda.inc from a local upstream checkout via tools/blend_reference.py.
#include "krkr_hda.inc"
#include "vn_alpha.h"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <stdexcept>
#include <vector>

namespace {
using Word = tjs_uint32;
using Image = std::vector<Word>;
using Clock = std::chrono::steady_clock;
#if defined(_MSC_VER)
#define NOINLINE __declspec(noinline)
#else
#define NOINLINE __attribute__((noinline))
#endif
NOINLINE void baseline(Word* dst, const Word* src, int n) { KRKR_HDA(dst, src, n); }
NOINLINE void candidate(Word* dst, const Word* src, int n) { vnr::overSpan<true>(dst, dst, src, n); }

unsigned compareAll() {
    std::mt19937 bits(4622);
    Image a(4112), b(a.size()), src(a.size());
    unsigned checked = 0;
    for (int offset = 0; offset < 8; offset++) {
        for (int n = 0; n <= 4096; n += n < 256 ? 1 : 43) {
            for (auto& v : a)
                v = bits();
            b = a;
            for (auto& v : src)
                v = bits();
            for (int j = 0; j < n; j += 31)
                src[7 - offset + j] = (src[7 - offset + j] & 0x00ffffffu) | ((j & 1) ? 0xff000000u : 0);
            baseline(a.data() + offset, src.data() + 7 - offset, n);
            candidate(b.data() + offset, src.data() + 7 - offset, n);
            if (a != b)
                throw std::runtime_error("Kirikiri Z HDA mismatch");
            checked += n;
        }
    }
    // All 16,777,216 combinations of source byte, destination byte and alpha.
    for (unsigned i = 0; i < 0x1000000u; i += 4096) {
        for (unsigned j = 0; j < 4096; j++) {
            unsigned v = i + j;
            src[j] = (v >> 16) * 0x1000000u + ((v >> 8) & 255) * 0x010101u;
            a[j] = (bits() & 0xff000000u) + (v & 255) * 0x010101u;
            b[j] = a[j];
        }
        baseline(a.data(), src.data(), 4096);
        candidate(b.data(), src.data(), 4096);
        if (a != b)
            throw std::runtime_error("Kirikiri Z HDA exhaustive mismatch");
        checked += 4096;
    }
    return checked;
}

void measure(const char* name, int width, int height, int frames, int mode, int passes) {
    const int stride = width + (width % 2 == 0 ? 0 : 2);
    std::mt19937 bits(1385);
    Image original(stride * height + 16), src(original.size());
    for (auto& v : original)
        v = bits();
    for (auto& v : src)
        v = bits();
    if (mode == 1)
        for (auto& v : src)
            v |= 0xff000000u;
    if (mode == 2)
        for (auto& v : src)
            v &= 0x00ffffffu;
    if (mode == 3)
        for (unsigned i = 0; i < src.size(); i++) {
            if ((i / 32) % 3)
                src[i] &= 0x00ffffffu;
        }
    Image dst(original.size());
    unsigned expected = 0;
    for (int p = -1; p < passes; p++) {
        dst = original;
        auto start = Clock::now();
        for (int j = 0; j < frames; j++) {
            for (int y = 0; y < height; y++) {
                auto* d = dst.data() + stride * y + (width & 1);
                auto* s = src.data() + stride * y + 3 * (width & 1);
#ifdef VN_COMPARE_UPSTREAM
                baseline(d, s, width);
#else
                candidate(d, s, width);
#endif
            }
        }
        auto dt = std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count();
        unsigned hash = 0;
        for (auto v : dst)
            hash = hash * 33 + v;
        if (p < 0)
            expected = hash;
        else {
            if (hash != expected)
                throw std::runtime_error("nondeterministic result");
            std::printf("%s %d %u %lld\n", name, width * height * frames, hash, (long long)dt);
        }
    }
}
} // namespace
int main(int argc, char** argv) {
    int passes = argc > 1 ? std::atoi(argv[1]) : 2;
    if (passes == 0) {
        std::printf("matched %u pixels\n", compareAll());
        return 0;
    }
    if (passes < 0 || passes > 200)
        return 2;
    measure("rowHot", 1920, 1, 4096, 0, passes);
    measure("badges", 87, 57, 1350, 0, passes);
    measure("sprite", 645, 801, 12, 3, passes);
    measure("opaque", 1280, 720, 6, 1, passes);
    measure("transparent", 1280, 720, 6, 2, passes);
    measure("mixed720", 1280, 720, 6, 0, passes);
    measure("mixed1080", 1920, 1080, 3, 0, passes);
}
