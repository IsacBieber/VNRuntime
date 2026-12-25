#include "vn_pixels.h"
#include "vn_alpha.h"
#if defined(VNR_WIDE_OBJECT) && defined(_MSC_VER)
#include <intrin.h>
#endif

namespace vnr {
#if defined(VNR_WIDE_OBJECT)
// This function lives in a different object. No AVX instructions may run
// before both the feature bit and the OS vector save area have been checked.
const Pixels& widePixels() noexcept;
static bool canUseAVX2() noexcept {
#if defined(_MSC_VER)
    int r[4]{};
    __cpuid(r, 0);
    if (r[0] < 7)
        return false;
    __cpuidex(r, 1, 0);
    constexpr int required = (1 << 27) | (1 << 28);
    if ((r[2] & required) != required || (_xgetbv(0) & 6) != 6)
        return false;
    __cpuidex(r, 7, 0);
    return (r[1] & (1 << 5)) != 0;
#else
    __builtin_cpu_init();
    return __builtin_cpu_supports("avx2");
#endif
}
#endif

const Pixels& nativePixels(bool allowAVX2) noexcept {
#if defined(__aarch64__)
    static constexpr const char* name = "neon";
#elif defined(__AVX2__)
    static constexpr const char* name = "avx2";
#elif defined(__SSE2__) || defined(_M_X64)
    static constexpr const char* name = "sse2";
#else
    static constexpr const char* name = "scalar";
#endif
    static constexpr Pixels base{name, overSpan<true>, overSpan<false>};
#if defined(VNR_WIDE_OBJECT)
    if (allowAVX2) {
        static const Pixels* const selected = canUseAVX2() ? &widePixels() : &base;
        return *selected;
    }
#else
    (void)allowAVX2;
#endif
    return base;
}
} // namespace vnr
