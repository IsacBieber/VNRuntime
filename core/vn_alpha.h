#pragma once
#include <cstdint>
#if defined(__aarch64__)
#include <arm_neon.h>
#elif defined(__AVX2__) || defined(__SSE2__) || defined(_M_X64)
#include <immintrin.h>
#endif

namespace vnr {
// Straight alpha over a color-only destination, as defined by the engine:
// d + floor((s-d)*a / 256). This is *not* a division by 255. In particular
// at a=255 the result is s - (s>d), so an opaque input cannot just be copied.
inline std::uint8_t overByte(unsigned d, unsigned s, unsigned a) noexcept {
    return static_cast<std::uint8_t>((d * (256 - a) + s * a) >> 8);
}
#if defined(__aarch64__)
// d*(256-a)+s*a stays in [0,65280]. Both intermediate results are
// nonnegative and fit in 16 bits. Use a single widening subtract-accumulate
// and add-accumulate instead of two full 32-bit products per eight pixels.
inline uint8x8_t overPlane(uint8x8_t d, uint8x8_t s, uint8x8_t a) noexcept {
    const auto base = vmlsl_u8(vshll_n_u8(d, 8), d, a);
    return vshrn_n_u16(vmlal_u8(base, s, a), 8);
}

// The caller supplies complete eight-pixel groups. Application code still
// owns clipping and any scalar tail. dst and old may be the same buffer.
template <bool hold>
__attribute__((noinline)) static void overGroups(std::uint32_t* dst, const std::uint32_t* old,
                                                 const std::uint32_t* src, int groups) noexcept {
    for (int i = 0; i < groups; ++i) {
        const auto source = vld4_u8(reinterpret_cast<const std::uint8_t*>(src));
        const auto base = vld4_u8(reinterpret_cast<const std::uint8_t*>(old));
        uint8x8x4_t output;
        output.val[0] = overPlane(base.val[0], source.val[0], source.val[3]);
        output.val[1] = overPlane(base.val[1], source.val[1], source.val[3]);
        output.val[2] = overPlane(base.val[2], source.val[2], source.val[3]);
        output.val[3] = hold ? base.val[3] : vdup_n_u8(0);
        vst4_u8(reinterpret_cast<std::uint8_t*>(dst), output);
        dst += 8;
        old += 8;
        src += 8;
    }
}
#endif

// Each target has its own instantiation to keep AVX2 out of the SSE2 object.
// Complete row, including unaligned starts and scalar tails. Exact aliasing
// of dst with old or src is supported. Other partial overlaps are not.
// For the two x86 paths the low byte of each product's high half is
// floor((s-d)*a/256) modulo 256. Byte addition restores the exact result.
template <bool hold>
static inline void overSpan(std::uint32_t* dst, const std::uint32_t* old, const std::uint32_t* src,
                            int count) noexcept {
    if (count <= 0)
        return;
    int i = 0;
#if defined(__aarch64__)
    if (count >= 8) {
        overGroups<hold>(dst, old, src, count / 8);
        i = count & ~7;
    }
#elif defined(__AVX2__)
    const auto rb = _mm256_set1_epi32(0x00ff00ff);
    const auto green = _mm256_set1_epi32(0x0000ff00);
    const auto pick = _mm256_setr_epi8(3, -1, 3, -1, 7, -1, 7, -1, 11, -1, 11, -1, 15, -1, 15, -1, 3, -1, 3,
                                       -1, 7, -1, 7, -1, 11, -1, 11, -1, 15, -1, 15, -1);
    for (; i <= count - 8; i += 8) {
        const auto s = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(src + i));
        const auto d = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(old + i));
        const auto alpha = _mm256_shuffle_epi8(s, pick);
        const auto lo = _mm256_sub_epi16(_mm256_and_si256(s, rb), _mm256_and_si256(d, rb));
        const auto hi = _mm256_sub_epi16(_mm256_srli_epi16(s, 8), _mm256_srli_epi16(d, 8));
        const auto deltaRB = _mm256_srli_epi16(_mm256_mullo_epi16(lo, alpha), 8);
        const auto deltaG = _mm256_and_si256(_mm256_mullo_epi16(hi, alpha), green);
        auto out = _mm256_add_epi8(d, _mm256_or_si256(deltaRB, deltaG));
        if (!hold)
            out = _mm256_and_si256(out, _mm256_set1_epi32(0x00ffffff));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(dst + i), out);
    }
#elif defined(__SSE2__) || defined(_M_X64)
    const auto rb = _mm_set1_epi32(0x00ff00ff);
    const auto green = _mm_set1_epi32(0x0000ff00);
    for (; i <= count - 4; i += 4) {
        const auto s = _mm_loadu_si128(reinterpret_cast<const __m128i*>(src + i));
        const auto d = _mm_loadu_si128(reinterpret_cast<const __m128i*>(old + i));
        const auto a = _mm_srli_epi32(s, 24);
        const auto alpha = _mm_or_si128(a, _mm_slli_epi32(a, 16));
        const auto lo = _mm_sub_epi16(_mm_and_si128(s, rb), _mm_and_si128(d, rb));
        const auto hi = _mm_sub_epi16(_mm_srli_epi16(s, 8), _mm_srli_epi16(d, 8));
        const auto deltaRB = _mm_srli_epi16(_mm_mullo_epi16(lo, alpha), 8);
        const auto deltaG = _mm_and_si128(_mm_mullo_epi16(hi, alpha), green);
        auto out = _mm_add_epi8(d, _mm_or_si128(deltaRB, deltaG));
        if (!hold)
            out = _mm_and_si128(out, _mm_set1_epi32(0x00ffffff));
        _mm_storeu_si128(reinterpret_cast<__m128i*>(dst + i), out);
    }
#endif
    for (; i < count; i++) {
        const auto d = old[i], s = src[i], a = s >> 24;
        dst[i] = (hold ? d & 0xff000000u : 0u) | overByte(d & 255, s & 255, a) |
                 (std::uint32_t(overByte((d >> 8) & 255, (s >> 8) & 255, a)) << 8) |
                 (std::uint32_t(overByte((d >> 16) & 255, (s >> 16) & 255, a)) << 16);
    }
}
} // namespace vnr
