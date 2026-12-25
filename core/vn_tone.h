#pragma once
// Constant RGB offsets on straight RGBA8. Operates in place on exactly the
// supplied pixels, even when the first pixel is not aligned. Alpha and the
// values of the input parameters do not affect saturation of other channels.
#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#elif defined(__aarch64__)
#include <arm_neon.h>
#elif defined(__SSE2__) || defined(_M_X64)
#include <emmintrin.h>
#endif

namespace vnr {
namespace tone {
inline unsigned char clamp(int v) noexcept {
    return static_cast<unsigned char>(v < 0 ? 0 : v > 255 ? 255 : v);
}
inline unsigned rgb(int r, int g, int b) noexcept {
    return unsigned(clamp(r)) | (unsigned(clamp(g)) << 8) | (unsigned(clamp(b)) << 16);
}
} // namespace tone

inline bool shiftRGBA(unsigned char* pixels, unsigned count, int r, int g, int b) noexcept {
    if ((!pixels && count) || r < -255 || r > 255 || g < -255 || g > 255 ||
        b < -255 || b > 255)
        return false;
    if (!(r || g || b)) return true;
#if defined(__wasm_simd128__)
    const auto plus = wasm_i32x4_splat(tone::rgb(r, g, b));
    const auto minus = wasm_i32x4_splat(tone::rgb(-r, -g, -b));
    for (; count >= 4; pixels += 16, count -= 4) {
        const auto v = wasm_v128_load(pixels);
        wasm_v128_store(pixels, wasm_u8x16_sub_sat(wasm_u8x16_add_sat(v, plus), minus));
    }
#elif defined(__aarch64__) && !defined(__AARCH64EB__)
    const auto plus = vreinterpretq_u8_u32(vdupq_n_u32(tone::rgb(r, g, b)));
    const auto minus = vreinterpretq_u8_u32(vdupq_n_u32(tone::rgb(-r, -g, -b)));
    for (; count >= 4; pixels += 16, count -= 4)
        vst1q_u8(pixels, vqsubq_u8(vqaddq_u8(vld1q_u8(pixels), plus), minus));
#elif defined(__SSE2__) || defined(_M_X64)
    const auto plus = _mm_set1_epi32(tone::rgb(r, g, b));
    const auto minus = _mm_set1_epi32(tone::rgb(-r, -g, -b));
    for (; count >= 4; pixels += 16, count -= 4) {
        const auto v = _mm_loadu_si128(reinterpret_cast<const __m128i*>(pixels));
        _mm_storeu_si128(reinterpret_cast<__m128i*>(pixels),
                         _mm_subs_epu8(_mm_adds_epu8(v, plus), minus));
    }
#endif
    for (; count; pixels += 4, --count) {
        pixels[0] = tone::clamp(pixels[0] + r);
        pixels[1] = tone::clamp(pixels[1] + g);
        pixels[2] = tone::clamp(pixels[2] + b);
    }
    return true;
}
} // namespace vnr
