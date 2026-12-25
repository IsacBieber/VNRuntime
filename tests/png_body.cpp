#include "vn_png.h"
#include <array>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <vector>

using namespace vnr::png;
using Bytes = std::vector<Byte>;

static unsigned reference(int a, int b, int c) {
    const int p = a + b - c;
    const int da = std::abs(p - a), db = std::abs(p - b), dc = std::abs(p - c);
    return da <= db && da <= dc ? a : db <= dc ? b : c;
}
static void put(Bytes& b, std::uint32_t n) {
    for (int i = 24; i >= 0; i -= 8)
        b.push_back(Byte(n >> i));
}
// A deterministic stand-in for the host checksum and inflater, specifically
// for testing bounds, ordering, failures and complete byte consumption.
static std::uint32_t check(const Byte* p, std::size_t n) {
    std::uint32_t c = 67;
    for (std::size_t i = 0; i < n; ++i)
        c = 17 * c + p[i];
    return c;
}
static bool identity(const Byte* p, std::size_t n, Byte* q, std::size_t m) {
    if (n != m)
        return false;
    std::memcpy(q, p, n);
    return true;
}
static void chunk(Bytes& v, std::uint32_t kind, Bytes x = {}) {
    put(v, std::uint32_t(x.size()));
    const auto start = v.size();
    put(v, kind);
    v.insert(v.end(), x.begin(), x.end());
    put(v, check(v.data() + start, 4 + x.size()));
}
constexpr std::uint32_t idat = 0x49444154u, iend = 0x49454e44u;
static Bytes wrap(const Bytes& filtered) {
    Bytes r;
    const auto mid = filtered.size() / 3;
    chunk(r, idat, Bytes(filtered.begin(), filtered.begin() + mid));
    chunk(r, idat);
    chunk(r, idat, Bytes(filtered.begin() + mid, filtered.end()));
    chunk(r, iend);
    return r;
}
static void boundary() {
    assert(!extent(0, 4, 4) && !extent(1, 1, 0) && !extent(0xffffffff, 0xffffffff, 3));
    assert(!extent(4096, 4096, 4) && !extent(2048, 1280, 4));
    assert(extent(2048, 1279, 4) == 8193 * 1279);
    assert(compact(nullptr, 0, check) == 0);
    Pixels out;
    const Bytes good = wrap({0, 6, 7, 8});
    for (std::size_t i = 0; i < good.size(); ++i) {
        auto b = good;
        b.resize(i);
        assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
        b = good;
        b[i] ^= 0x80u;
        assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    }
    for (auto f : {Bytes{6, 1, 2, 3}, Bytes{0, 1}, Bytes{0, 1, 2, 3, 4}, Bytes{}}) {
        auto b = wrap(f);
        assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    }
    auto b = good;
    chunk(b, iend);
    assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    b = {};
    chunk(b, idat, {0, 0, 0, 1});
    chunk(b, 0x74455874u);
    chunk(b, iend);
    assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    b = good;
    assert(out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    assert(!out.write(true, [](int) -> void* { return nullptr; }));
    assert(!out && out.filter(0) == 5);
    b = good;
    assert(out.prepare(b.data(), b.size(), 1, 1, 3, check, identity));
    b = good;
    assert(!out.prepare(b.data(), b.size(), 1, 1, 3, check, [](auto...) { return false; }));
    assert(!out);
}
static void rows(unsigned bpp, unsigned w, unsigned h, bool blue, unsigned first, std::mt19937& g) {
    const unsigned pitch = bpp * w;
    Bytes raw(pitch * h), filtered;
    for (auto& k : raw)
        k = Byte(g());
    for (unsigned y = 0; y < h; y++) {
        unsigned f = y ? g() % 5 : first;
        filtered.push_back(Byte(f));
        for (unsigned i = 0; i < pitch; ++i) {
            const auto pos = y * pitch + i;
            const int a = i >= bpp ? raw[pos - bpp] : 0;
            const int b = y ? raw[pos - pitch] : 0;
            const int c = y && i >= bpp ? raw[pos - pitch - bpp] : 0;
            const int pred[5] = {0, a, b, (a + b) / 2, int(reference(a, b, c))};
            filtered.push_back(Byte(int(raw[pos]) - pred[f]));
        }
    }
    auto bytes = wrap(filtered);
    Pixels pic;
    assert(pic.prepare(bytes.data(), bytes.size(), w, h, bpp, check, identity));
    assert(pic.filter(0) == first);
    Bytes dest(w * 4 + 8, 99);
    int last = -1;
    unsigned next = 0;
    auto callback = [&](int y) -> Byte* {
        if (y >= 0) {
            assert(last == -1 && unsigned(y) == next);
            last = y;
            return dest.data() + 1;
        }
        assert(y == -1 && last == int(next) && dest[0] == 99 && dest[w * 4 + 1] == 99);
        for (unsigned i = 0; i < w; ++i) {
            auto* src = &raw[next * pitch + i * bpp];
            auto* pixel = &dest[1 + i * 4];
            assert(pixel[0] == src[blue ? 2 : 0] && pixel[1] == src[1] && pixel[2] == src[blue ? 0 : 2]);
            assert(pixel[3] == (bpp == 4 ? src[3] : 255));
        }
        ++next;
        last = -1;
        return nullptr;
    };
    assert(pic.write(blue, callback) && next == h && !pic);
    assert(!pic.write(blue, callback));
}
int main() {
    boundary();
    for (int a = 0; a < 256; ++a)
        for (int b = 0; b < 256; ++b)
            for (int c = 0; c < 256; ++c)
                assert(paeth(a, b, c) == reference(a, b, c));
    std::mt19937 g(33);
    for (unsigned bpp : {3, 4})
        for (bool blue : {false, true})
            for (unsigned f = 0; f < 5; ++f) {
                for (unsigned w = 1; w <= 72; ++w)
                    rows(bpp, w, 17, blue, f, g);
                for (unsigned w : {129, 257, 1920, 1921})
                    rows(bpp, w, 21, blue, f, g);
            }
    std::puts("PNG body, bounds, filters, Paeth triples and callback order verified");
}
