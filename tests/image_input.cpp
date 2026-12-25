#include "vn_image_input.h"
#include <algorithm>
#include <atomic>
#include <cassert>
#include <cstdint>
#include <limits>
#include <random>
#include <vector>

using U = std::uint64_t;
constexpr U base = (1ull << 39) + 285;
static unsigned char byteAt(U pos) { return static_cast<unsigned char>(pos * 19 ^ (pos >> 15)); }

struct Source {
    U size;
    std::atomic<unsigned>* calls;
    int fault = 0;
    bool operator()(U pos, void* dst, std::size_t n) const {
        ++*calls;
        assert(pos >= base && pos - base < size && n && n <= size - (pos - base));
        auto* p = static_cast<unsigned char*>(dst);
        if (fault && n > 65536 && pos == base) {
            p[0] = 0x67;
            if (fault == 1)
                throw 1;
            return false;
        }
        for (std::size_t i = 0; i < n; ++i)
            p[i] = byteAt(pos + i);
        return true;
    }
};
using Input = vnr::ImageInput<Source>;
static void exact(Input& image, U pos, std::size_t n) {
    std::vector<unsigned char> out(n + 2, 0xff);
    assert(image(pos, out.data() + 1, n));
    assert(out.front() == 0xff && out.back() == 0xff);
    for (std::size_t i = 0; i < n; ++i)
        assert(out[i + 1] == byteAt(pos + i));
}

int main() {
    vnr::Stripes<2> team;
    std::atomic<unsigned> calls{0};
    std::mt19937 rng(4037);
    for (unsigned n : {1u, 1023u, 1024u, 32769u, 262143u, 262144u, 2613577u, unsigned(Input::limit),
                       unsigned(Input::limit) + 1}) {
        for (unsigned prefix : {1u, 128u, 8192u, 8193u}) {
            if (prefix > n)
                continue;
            Input image({n, &calls}, base, n, &team);
            unsigned char c = 0x8b;
            assert(!image(base - 1, &c, 1) && !image(base, &c, n + 1));
            assert(!image(base + n, &c, 1) && !image(base, nullptr, 1));
            volatile std::size_t overlong = std::numeric_limits<std::size_t>::max();
            assert(!image(base + 1, &c, overlong));
            assert(image(base + n, nullptr, 0) && !image(base + n + 1, nullptr, 0));
            assert(c == 0x8b);
            calls = 0;
            exact(image, base, prefix);
            const bool bulk = n >= 1024 && n <= Input::limit && prefix <= 8192 && prefix < n;
            const auto first = calls.load();
            for (int i = 0; i < 100; ++i) {
                auto x = rng() % n;
                exact(image, base + x, std::min<std::size_t>(rng() % 1536, n - x));
            }
            if (bulk)
                assert(calls == first && first > 0 && first <= 3);
            assert(!image.take(n - 1));
            auto data = image.take(n);
            assert(bool(data) == bulk);
            assert(!image.take(n));
            if (data) {
                for (unsigned i = 0; i < n; ++i)
                    assert(data[i] == byteAt(base + i));
                std::fill_n(data.get(), n, 0x8b);
            }
            exact(image, base, std::min(n, 512u));
            exact(image, base + n - 1, 1);
        }
    }
    for (auto workers : {&team, static_cast<vnr::Stripes<2>*>(nullptr)}) {
        for (int failure : {1, 2}) {
            Input image({901100, &calls, failure}, base, 901100, workers);
            exact(image, base, 32);
            assert(!image.take(901100));
            exact(image, base + 901090, 10);
            exact(image, base, 32);
        }
    }
    Input sparse({912511, &calls}, base, 912511, &team);
    exact(sparse, base + 1, 32);
    exact(sparse, base, 32);
    assert(!sparse.take(912511));
    Input overflow({123, &calls}, std::numeric_limits<U>::max() - 99, 123);
    unsigned char byte = 0;
    assert(!overflow(std::numeric_limits<U>::max() - 99, &byte, 1));
}
