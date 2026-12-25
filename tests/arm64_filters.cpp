// Run freestanding AArch64 CPU checks without the Android runtime.
#include "vn_png.h"
#include "vn_slide.h"

#if !defined(__aarch64__) || !defined(__ARM_NEON) || defined(VNR_PNG_SCALAR)
#error Expected the AArch64 NEON implementation
#endif

using Byte = unsigned char;

// The test binary has no runtime. Provide only the memory operations needed
// by the pure kernels. The normal Android library uses its own platform libc.
extern "C" void* memcpy(void* dst, const void* src, std::size_t n) {
    auto* out = static_cast<volatile Byte*>(dst);
    auto* in = static_cast<const volatile Byte*>(src);
    for (std::size_t i = 0; i < n; ++i)
        out[i] = in[i];
    return dst;
}
extern "C" void* memset(void* dst, int c, std::size_t n) {
    auto* out = static_cast<volatile Byte*>(dst);
    for (std::size_t i = 0; i < n; ++i)
        out[i] = Byte(c);
    return dst;
}

template <unsigned Channels>
void pixels(Byte* dest, Byte* row, const Byte* previous, unsigned width, unsigned filter, bool reverse) {
    vnr::png::restore<Channels>(row, previous, width * Channels, filter);
    if (reverse)
        vnr::png::convert<Channels, true>(row, dest, width);
    else
        vnr::png::convert<Channels, false>(row, dest, width);
}

extern "C" unsigned test_row(Byte* dest, Byte* row, const Byte* previous, unsigned width, unsigned filter,
                             unsigned channels, unsigned reverse) {
    if (channels == 3)
        pixels<3>(dest, row, previous, width, filter, reverse);
    else
        pixels<4>(dest, row, previous, width, filter, reverse);
    return width;
}

extern "C" unsigned test_window(Byte* dest, unsigned size, const Byte* packed, unsigned n, Byte* history,
                                unsigned pos) {
    return vnr::slide::decode(dest, size, packed, n, history, pos) ? pos : 4096;
}
