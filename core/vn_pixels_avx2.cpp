#include "vn_pixels.h"
#include "vn_alpha.h"
#ifndef __AVX2__
#error This translation unit requires AVX2. Use core/pixels.cmake.
#endif

namespace vnr {
const Pixels& widePixels() noexcept {
    static constexpr Pixels wide{"avx2", overSpan<true>, overSpan<false>};
    return wide;
}
} // namespace vnr
