#include "vn_tone.h"
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <vector>

int main() {
    using vnr::shiftRGBA;
    assert(shiftRGBA(nullptr, 0, 1, 2, 3));
    assert(!shiftRGBA(nullptr, 1, 0, 0, 0));
    std::vector<unsigned char> a(1100);
    for (unsigned i = 0; i < a.size(); ++i) a[i] = (i * 67u + i / 4) & 255;
    for (int d = -255; d <= 255; ++d) {
        const int delta[] = {d, -d, d / 3, 0};
        for (unsigned offset = 0; offset < 16; ++offset) {
            for (unsigned n : {0, 1, 2, 3, 4, 5, 7, 16, 257}) {
                auto actual = a, ref = a;
                for (unsigned i = 0; i < n * 4; ++i)
                    ref[offset+i] = static_cast<unsigned char>(
                        std::clamp(int(a[offset+i]) + delta[i % 4], 0, 255));
                assert(shiftRGBA(actual.data() + offset, n, delta[0], delta[1], delta[2]));
                assert(ref == actual);
            }
        }
    }
    auto before = a;
    assert(!shiftRGBA(a.data(), 2, 256, -10, 1));
    assert(!shiftRGBA(a.data(), 1, 0, -256, 0));
    assert(!shiftRGBA(a.data(), 1, 0, 1, INT32_MIN));
    assert(before == a);
}
