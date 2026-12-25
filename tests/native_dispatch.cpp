#include "vn_pixels.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdio>
#include <cstring>
#include <random>

namespace {
using Word = std::uint32_t;
using Row = std::array<Word, 1040>;

Word reference(Word d, Word s, bool hold) {
    Word a = s >> 24, out = hold ? d & 0xff000000u : 0;
    for (int shift = 0; shift < 24; shift += 8) {
        Word flat = ((d >> shift) & 255) * (256 - a) + ((s >> shift) & 255) * a;
        out |= (flat >> 8) << shift;
    }
    return out;
}

unsigned test(const vnr::Pixels& api) {
    std::mt19937 bits(51701);
    unsigned done = 0;
    Row old{}, src{}, out{};
    for (int i = 0; i < 1040; ++i) {
        old[i] = bits();
        src[i] = bits();
    }
    for (bool hold : {true, false}) {
        auto fn = hold ? api.keepAlpha : api.clearAlpha;
        fn(nullptr, nullptr, nullptr, 0);
        fn(nullptr, nullptr, nullptr, -1);
        for (int n = 1; n <= 1024; n += n < 96 ? 1 : 17) {
            for (int offset = 0; offset < 8; ++offset) {
                const int from = 7 - offset;
                auto a = old, b = src;
                out.fill(0x73512748);
                auto expected = out, ea = old, eb = src;
                for (int j = 0; j < n; ++j) {
                    expected[j + offset] = ea[j + offset] = eb[j + from] =
                        reference(old[j + offset], src[j + from], hold);
                }
                fn(&out[offset], &old[offset], &src[from], n);
                fn(&a[offset], &a[offset], &src[from], n);
                fn(&b[from], &old[offset], &b[from], n);
                assert(out == expected && a == ea && b == eb);
                done += 3 * n;
            }
        }
    }
    return done;
}
} // namespace

int main() {
    const auto& narrow = vnr::nativePixels(false);
    const auto& selected = vnr::nativePixels();
    assert(&selected == &vnr::nativePixels(true));
    assert(&narrow == &vnr::nativePixels(false));
#if defined(VNR_EXPECT_NARROW)
    assert(&selected == &narrow);
#elif defined(__x86_64__) && (defined(__GNUC__) || defined(__clang__))
    assert(std::strcmp(narrow.isa, "sse2") == 0);
    assert(std::strcmp(selected.isa, __builtin_cpu_supports("avx2") ? "avx2" : "sse2") == 0);
#endif
    unsigned count = test(narrow) + test(selected);
    std::printf("baseline %s, selected %s, %u pixels checked\n", narrow.isa, selected.isa, count);
}
