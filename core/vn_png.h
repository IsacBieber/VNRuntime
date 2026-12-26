#pragma once
// Optional PNG pixel stage. The host's PNG implementation still reads and
// validates the header, palette, metadata, bit depth, colour type and mode.
// The input here must start exactly at the first IDAT length field. Only an
// uninterrupted IDAT sequence followed by an empty IEND is accepted.
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

#if !defined(VNR_PNG_SCALAR) && (defined(__ARM_NEON) || defined(VNR_PNG_TEST_VECTOR)) &&                   \
    (defined(__clang__) || (defined(__GNUC__) && __GNUC__ >= 9))
#define VNR_PNG_VECTOR
#elif !defined(VNR_PNG_SCALAR) &&                                                                          \
    (defined(__SSE2__) || defined(_M_X64) || (defined(_M_IX86_FP) && _M_IX86_FP >= 2))
#include <emmintrin.h>
#define VNR_PNG_SSE2
#endif

#if defined(VNR_PNG_VECTOR) && defined(__aarch64__) && defined(__ARM_NEON)
#include <arm_neon.h>
#define VNR_PNG_NEON
#endif

namespace vnr::png {
using Byte = unsigned char;
constexpr std::size_t maxPacked = 4u << 20;
constexpr std::size_t maxFiltered = 10u << 20;

inline std::uint32_t be(const Byte* p) noexcept {
    return (std::uint32_t(p[0]) << 24) | (std::uint32_t(p[1]) << 16) | (std::uint32_t(p[2]) << 8) | p[3];
}
inline std::size_t extent(std::uint32_t width, std::uint32_t height, unsigned bpp) noexcept {
    if ((bpp != 3 && bpp != 4) || !width || !height || width > 65535 || height > 65535)
        return 0;
    const auto stride = std::size_t(width) * bpp + 1;
    return height <= maxFiltered / stride ? stride * height : 0;
}
// CRC is supplied by the same backend as the inflater. The input belongs to
// the caller, is writable, and is no longer needed after this operation.
template <class Check> std::size_t compact(Byte* data, std::size_t len, Check crc) {
    if (!data || len > maxPacked)
        return 0;
    std::size_t used = 0;
    std::size_t i = 0;
    while (len - i >= 12) {
        const auto* p = data + i;
        const std::size_t n = be(p);
        if (n > len - i - 12 || crc(p + 4, n + 4) != be(p + n + 8))
            return 0;
        if (be(p + 4) == 0x49454e44u) // IEND
            return (n == 0 && len - i == 12) ? used : 0;
        if (be(p + 4) != 0x49444154u)
            return 0;
        std::memmove(data + used, p + 8, n);
        used += n;
        i += n + 12;
    }
    return 0;
}

inline Byte paeth(int left, int up, int ul) noexcept {
    // Endpoints win ties. Inside the middle third the nearest value is ul.
    const int lo = std::min(left, up), hi = std::max(left, up);
    const int test = 3 * ul - left - up;
    return Byte(test <= lo ? hi : (test >= hi ? lo : ul));
}
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_NEON)
// If left == upper-left, Paeth predicts the upper pixel. A run of zero
// residuals preserves this equality, so both the output and the next state
// are already present in the previous row. Never cross the scanline end.
inline bool copyEqualBlock(Byte* p, const Byte* prev, std::size_t i) noexcept {
#if defined(VNR_PNG_SSE2)
    const auto load = [](const Byte* q) {
        return _mm_loadu_si128(reinterpret_cast<const __m128i*>(q));
    };
    const auto a = _mm_or_si128(load(p+i), load(p+i+16));
    const auto b = _mm_or_si128(load(p+i+32), load(p+i+48));
    if (_mm_movemask_epi8(_mm_cmpeq_epi8(_mm_or_si128(a, b), _mm_setzero_si128())) != 65535)
        return false;
#else
    const auto a = vorrq_u8(vld1q_u8(p+i), vld1q_u8(p+i+16));
    const auto b = vorrq_u8(vld1q_u8(p+i+32), vld1q_u8(p+i+48));
    if (vmaxvq_u8(vorrq_u8(a, b))) return false;
#endif
    if (i && std::memcmp(p+i-4, prev+i-4, 4) != 0) return false;
    std::memcpy(p+i, prev+i, 64);
    return true;
}

// Four independent byte lanes per pixel. A local prefix sum within each
// group of four pixels plus the previous group's last pixel reconstructs Sub.
inline void subRGBA(Byte* p, std::size_t n) noexcept {
    std::size_t i = 0;
#if defined(VNR_PNG_SSE2)
    auto carry = _mm_setzero_si128();
    for (; i + 16 <= n; i += 16) {
        auto x = _mm_loadu_si128(reinterpret_cast<const __m128i*>(p+i));
        x = _mm_add_epi8(x, _mm_slli_si128(x, 4));
        x = _mm_add_epi8(x, _mm_slli_si128(x, 8));
        x = _mm_add_epi8(x, carry);
        _mm_storeu_si128(reinterpret_cast<__m128i*>(p+i), x);
        carry = _mm_shuffle_epi32(x, 255);
    }
#else
    const auto zero = vdupq_n_u8(0);
    auto carry = zero;
    for (; i + 16 <= n; i += 16) {
        auto x = vld1q_u8(p+i);
        x = vaddq_u8(x, vextq_u8(zero, x, 12));
        x = vaddq_u8(x, vextq_u8(zero, x, 8));
        x = vaddq_u8(x, carry);
        vst1q_u8(p+i, x);
        carry = vreinterpretq_u8_u32(vdupq_laneq_u32(vreinterpretq_u32_u8(x), 3));
    }
#endif
    for (i = std::max<std::size_t>(i,4); i < n; ++i)
        p[i] = Byte(p[i] + p[i-4]);
}

// The PNG average rounds down. SSE2 rounds up, so compute on complemented
// inputs and keep the running pixel complemented across iterations.
inline void averageRGBA(Byte* p, const Byte* prev, std::size_t n) noexcept {
#if defined(VNR_PNG_SSE2)
    const auto ones = _mm_set1_epi8(-1);
    auto inverted = ones;
    for (std::size_t i=0; i<n; i+=4) {
        int up, delta;
        std::memcpy(&up, prev+i, 4);
        std::memcpy(&delta, p+i, 4);
        const auto pred = _mm_avg_epu8(inverted, _mm_xor_si128(_mm_cvtsi32_si128(up), ones));
        inverted = _mm_sub_epi8(pred, _mm_cvtsi32_si128(delta));
        const int out = ~_mm_cvtsi128_si32(inverted);
        std::memcpy(p+i, &out, 4);
    }
#else
    auto left = vdup_n_u8(0);
    for (std::size_t i=0; i<n; i+=4) {
        uint8x8_t up{}, delta{};
        std::memcpy(&up, prev+i, 4);
        std::memcpy(&delta, p+i, 4);
        left = vadd_u8(vhadd_u8(left, up), delta);
        std::memcpy(p+i, &left, 4);
    }
#endif
}
#endif

#if defined(VNR_PNG_VECTOR)
template <unsigned Bpp> inline void paethRow(Byte* p, const Byte* prev, std::size_t n) noexcept {
    // Clang/GCC vector operations also allow this ARM path to be exercised
    // by host-side tests on machines without the ARM instruction set.
    using Pixel = Byte __attribute__((vector_size(4)));
    using Lanes = short __attribute__((vector_size(8)));
    Lanes left{}, ul{};
    auto widen = [](const Byte* data) {
        Pixel x{};
        std::memcpy(&x, data, Bpp);
        return __builtin_convertvector(x, Lanes);
    };
    for (std::size_t i = 0; i < n; i += Bpp) {
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_NEON)
        if constexpr (Bpp == 4) {
            if (!(i & 63u) && i + 64 <= n && copyEqualBlock(p, prev, i)) {
                left = ul = widen(prev + i + 60);
                i += 64 - Bpp;
                continue;
            }
        }
#endif
        const auto up = widen(prev + i);
        const auto lo = left < up ? left : up;
        const auto hi = left > up ? left : up;
        const auto test = ul + ul + ul - left - up;
        const auto pred = test <= lo ? hi : (test >= hi ? lo : ul);
        left = (widen(p + i) + pred) & Lanes{255, 255, 255, 255};
        const Pixel value = __builtin_convertvector(left, Pixel);
        std::memcpy(p + i, &value, Bpp);
        ul = up;
    }
}
#elif defined(VNR_PNG_SSE2)
template <unsigned Bpp> inline void paethRow(Byte* p, const Byte* prev, std::size_t n) noexcept {
    // One pixel's channels in independent 16-bit lanes. The left pixel is
    // loop-carried. Up and up-left are from the untouched previous row.
    const auto zero = _mm_setzero_si128();
    auto left = zero, ul = zero;
    const auto widen = [zero](const Byte* b) {
        std::uint32_t x;
        std::memcpy(&x, b, sizeof(x));
        return _mm_unpacklo_epi8(_mm_cvtsi32_si128(int(x)), zero);
    };
    const auto limit = n - (Bpp == 3 ? 3u : 0u);
    for (std::size_t i = 0; i < limit; i += Bpp) {
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_NEON)
        if constexpr (Bpp == 4) {
            if (!(i & 63u) && i + 64 <= n && copyEqualBlock(p, prev, i)) {
                left = ul = widen(prev + i + 60);
                i += 64 - Bpp;
                continue;
            }
        }
#endif
        const auto up = widen(prev + i);
        const auto lo = _mm_min_epi16(left, up);
        const auto hi = _mm_max_epi16(left, up);
        const auto triple = _mm_add_epi16(_mm_add_epi16(ul, ul), ul);
        const auto test = _mm_sub_epi16(triple, _mm_add_epi16(left, up));
        const auto a = _mm_andnot_si128(_mm_cmpgt_epi16(test, lo), _mm_xor_si128(hi, ul));
        const auto b = _mm_andnot_si128(_mm_cmpgt_epi16(hi, test), _mm_xor_si128(lo, ul));
        const auto pred = _mm_xor_si128(_mm_xor_si128(a, b), ul);
        left = _mm_add_epi8(pred, widen(p + i));
        ul = up;
        const auto v = std::uint32_t(_mm_cvtsi128_si32(_mm_packus_epi16(left, zero)));
        if constexpr (Bpp == 4) {
            std::memcpy(p + i, &v, 4);
        } else {
            std::memcpy(p + i, &v, 2);
            p[i + 2] = Byte(v >> 16);
        }
    }
    if constexpr (Bpp == 3) {
        // The last RGB triple might end exactly at the allocation boundary.
        for (std::size_t i = limit; i < n; ++i)
            p[i] = Byte(p[i] + (i < Bpp ? prev[i] : paeth(p[i - Bpp], prev[i], prev[i - Bpp])));
    }
}
#endif
template <unsigned Bpp>
inline void restore(Byte* p, const Byte* prev, std::size_t n, unsigned filter) noexcept {
    static_assert(Bpp == 3 || Bpp == 4);
    if (!filter)
        return;
    if (!prev) {
        if (filter == 2)
            return;
        if (filter == 4)
            filter = 1;
    }
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_NEON)
    if constexpr (Bpp == 4) {
        if (filter == 1 && n >= 16) return subRGBA(p, n);
        if (filter == 3 && prev && !(n & 3)) return averageRGBA(p, prev, n);
    }
#endif
    if (filter == 1) {
        for (std::size_t i = Bpp; i < n; ++i)
            p[i] = Byte(p[i] + p[i - Bpp]);
    } else if (filter == 2) {
        for (std::size_t i = 0; i < n; ++i)
            p[i] = Byte(p[i] + prev[i]);
    } else if (filter == 3) {
        if (!prev) {
            for (std::size_t i = Bpp; i < n; ++i)
                p[i] = Byte(p[i] + (p[i - Bpp] >> 1));
        } else {
            for (unsigned i = 0; i < Bpp; ++i)
                p[i] = Byte(p[i] + (prev[i] >> 1));
            for (std::size_t i = Bpp; i < n; ++i)
                p[i] = Byte(p[i] + ((p[i - Bpp] + prev[i]) >> 1));
        }
    } else {
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_VECTOR)
        paethRow<Bpp>(p, prev, n);
#else
        for (unsigned i = 0; i < Bpp; ++i)
            p[i] = Byte(p[i] + prev[i]);
        for (std::size_t i = Bpp; i < n; ++i)
            p[i] = Byte(p[i] + paeth(p[i - Bpp], prev[i], prev[i - Bpp]));
#endif
    }
}

template <unsigned Bpp, bool BlueFirst>
inline void convert(const Byte* p, Byte* dest, unsigned width) noexcept {
    if constexpr (Bpp == 4 && !BlueFirst) {
        if (p != dest && width) std::memcpy(dest, p, std::size_t(width) * 4);
        return;
    }
#if defined(VNR_PNG_SSE2) || defined(VNR_PNG_NEON)
    if constexpr (Bpp == 4 && BlueFirst) {
        for (; width >= 4; width -= 4, p += 16, dest += 16) {
#if defined(VNR_PNG_SSE2)
            const auto src = _mm_loadu_si128(reinterpret_cast<const __m128i*>(p));
            const auto mask = _mm_set1_epi32(0x00ff00ff);
            const auto rb = _mm_and_si128(src, mask);
            const auto swapped = _mm_or_si128(_mm_slli_epi32(rb, 16), _mm_srli_epi32(rb, 16));
            _mm_storeu_si128(reinterpret_cast<__m128i*>(dest),
                             _mm_or_si128(swapped, _mm_andnot_si128(mask, src)));
#else
            const auto src = vld1q_u8(p);
            const auto swapped = vreinterpretq_u8_u16(vrev32q_u16(vreinterpretq_u16_u8(src)));
            vst1q_u8(dest, vbslq_u8(vreinterpretq_u8_u16(vdupq_n_u16(255)), swapped, src));
#endif
        }
    }
#endif
    for (unsigned x = 0; x < width; ++x, p += Bpp, dest += 4) {
        // The RGBA tail may be converted in place. Save red before writing blue.
        const Byte red = p[0], blue = p[2];
        dest[0] = BlueFirst ? blue : red;
        dest[1] = p[1];
        dest[2] = BlueFirst ? red : blue;
        dest[3] = Bpp == 4 ? p[3] : 255;
    }
}

// Prepare privately before the host starts constructing its destination.
// No partial scanlines or pointers survive a failed attempt.
class Pixels {
    std::unique_ptr<Byte[]> filtered_;
    std::size_t stride_ = 0;
    unsigned w_ = 0, h_ = 0, channels_ = 0;

  public:
    template <class Check, class Inflate>
    bool prepare(Byte* packed, std::size_t bytes, unsigned w, unsigned h, unsigned channels, Check crc,
                 Inflate inflate) {
        filtered_.reset();
        w_ = h_ = channels_ = 0;
        stride_ = 0;
        const auto full = extent(w, h, channels);
        if (!full)
            return false;
        const auto z = compact(packed, bytes, crc);
        if (!z)
            return false;
        std::unique_ptr<Byte[]> temp(new (std::nothrow) Byte[full]);
        if (!temp || !inflate(packed, z, temp.get(), full))
            return false;
        const auto stride = full / h;
        for (std::size_t y = 0; y < full; y += stride)
            if (temp[y] > 4)
                return false;
        filtered_ = std::move(temp);
        w_ = w;
        h_ = h;
        stride_ = stride;
        channels_ = channels;
        return true;
    }
    explicit operator bool() const noexcept { return bool(filtered_); }
    unsigned filter(unsigned y) const noexcept { return filtered_ && y < h_ ? filtered_[y * stride_] : 5; }

  private:
    template <unsigned Bpp, bool BlueFirst, class Sink> bool deliver(Sink& sink) {
        if (!filtered_)
            return false;
        auto data = std::move(filtered_);
        Byte* prev = nullptr;
        for (unsigned y = 0; y < h_; ++y) {
            Byte* p = data.get() + y * stride_ + 1;
            restore<Bpp>(p, prev, stride_ - 1, p[-1]);
            auto* out = static_cast<Byte*>(sink(int(y)));
            if (!out)
                return false;
            convert<Bpp, BlueFirst>(p, out, w_);
            sink(-1);
            prev = p;
        }
        return true;
    }

  public:
    template <class Sink> bool write(bool blueFirst, Sink sink) {
        if (channels_ == 3)
            return blueFirst ? deliver<3, true>(sink) : deliver<3, false>(sink);
        return blueFirst ? deliver<4, true>(sink) : deliver<4, false>(sink);
    }
};
} // namespace vnr::png
#ifdef VNR_PNG_NEON
#undef VNR_PNG_NEON
#endif
#ifdef VNR_PNG_SSE2
#undef VNR_PNG_SSE2
#endif
#ifdef VNR_PNG_VECTOR
#undef VNR_PNG_VECTOR
#endif
