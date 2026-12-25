#pragma once
#include <cstdint>

namespace vnr {
using BlendSpan = void (*)(std::uint32_t* dst, const std::uint32_t* old, const std::uint32_t* src,
                           int count) noexcept;

// Borrow for the lifetime of this library. Copy the function pointer once
// when configuring the presenter, outside the inner loop.
struct Pixels {
    const char* isa;
    BlendSpan keepAlpha;
    BlendSpan clearAlpha;
};

// The default checks CPU and OS support once. Passing false selects the
// baseline target even on a wide-vector machine. Both tables are immutable.
const Pixels& nativePixels(bool allowAVX2 = true) noexcept;
} // namespace vnr
