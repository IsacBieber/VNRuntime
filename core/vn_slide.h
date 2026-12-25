#pragma once
// TLG5: decode one color plane into a non-aliasing output block. Reuse
// already produced bytes as the sliding dictionary and commit only the
// last window. The 4096-byte prior dictionary is untouched on failure.
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace vnr::slide {
using Byte = unsigned char;
constexpr unsigned window = 4096, mask = window - 1;

inline void ringRead(Byte* out, const Byte* history, unsigned index, std::size_t count) noexcept {
    const auto first = count < window - index ? count : window - index;
    std::memcpy(out, history + index, first);
    if (count > first)
        std::memcpy(out + first, history, count - first);
}
inline void ringWrite(Byte* history, unsigned index, const Byte* data, std::size_t count) noexcept {
    const auto first = count < window - index ? count : window - index;
    std::memcpy(history + index, data, first);
    if (count > first)
        std::memcpy(history, data + first, count - first);
}

// Small matches dominate TLG files. Read only bytes already produced.
// Source and destination do not overlap here, even for a distance of n.
inline void copyBlock(Byte* out, const Byte* p, std::size_t n) noexcept {
    if (n >= 16) {
        std::memcpy(out, p, n);
    } else if (n >= 8) {
        std::memcpy(out, p, 8);
        std::memcpy(out + n - 8, p + n - 8, 8);
    } else if (n >= 4) {
        std::memcpy(out, p, 4);
        std::memcpy(out + n - 4, p + n - 4, 4);
    } else if (n) {
        out[0] = p[0];
        if (n > 1)
            out[1] = p[1];
        if (n > 2)
            out[2] = p[2];
    }
}
inline void repeat(Byte* dst, std::size_t distance, std::size_t count) noexcept {
    if (count <= distance) {
        copyBlock(dst, dst - distance, count);
        return;
    }
    if (distance == 1) {
        std::memset(dst, dst[-1], count);
        return;
    }
    while (count > distance) {
        copyBlock(dst, dst - distance, distance);
        dst += distance;
        count -= distance;
        distance += distance;
    }
    copyBlock(dst, dst - distance, count);
}
inline bool decode(Byte* dst, std::size_t size, const Byte* in, std::size_t bytes, Byte* history,
                   unsigned& index) noexcept {
    if (!dst || !history || !in || index >= window || !size || !bytes)
        return false;
    std::size_t used = 0;
    while (bytes) {
        unsigned flags = *in++;
        if (!--bytes)
            return false;
        if (!flags && bytes >= 8 && size - used >= 8) {
            std::memcpy(dst + used, in, 8);
            used += 8;
            in += 8;
            bytes -= 8;
            continue;
        }
        for (unsigned n = 0; n < 8 && bytes; ++n, flags >>= 1) {
            if (!(flags & 1)) {
                if (used == size)
                    return false;
                dst[used++] = *in++;
                --bytes;
                continue;
            }
            if (bytes < 2)
                return false;
            const unsigned code = in[0] + 256u * in[1];
            in += 2;
            bytes -= 2;
            std::size_t length = 3 + (code >> 12);
            if (length == 18) {
                if (!bytes)
                    return false;
                length += *in++;
                --bytes;
            }
            if (length > size - used)
                return false;
            const unsigned pos = code & mask;
            const unsigned distance = ((unsigned(used) + index - pos - 1) & mask) + 1;
            if (used < distance) {
                const auto left = distance - used;
                const auto take = left < length ? left : length;
                ringRead(dst + used, history, pos, take);
                used += take;
                length -= take;
                if (!length)
                    continue;
            }
            repeat(dst + used, distance, length);
            used += length;
        }
    }
    if (used != size)
        return false;
    const auto keep = used < window ? used : window;
    ringWrite(history, (index + unsigned(used - keep)) & mask, dst + used - keep, keep);
    index = (index + unsigned(used)) & mask;
    return true;
}
} // namespace vnr::slide
