#include "vn_image_ranges.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cassert>
#include <cstdint>
#include <limits>
#include <list>
#include <random>
#include <thread>
#include <tuple>
#include <vector>

namespace {
using U = std::uint64_t;
using Block = std::array<unsigned char, 1024>;
void fill(U id, U pos, void* dst, std::size_t n) {
    auto* out = static_cast<unsigned char*>(dst);
    for (std::size_t i = 0; i < n; ++i)
        out[i] = static_cast<unsigned char>((id * 61 + (i + pos) * 29) ^ (pos >> 32));
}

void basic() {
    vnr::ImageRanges<2> cache(2048), other(2048);
    bool hit = true;
    Block bytes{}, copy{};
    int reads = 0;
    auto read = [&](U pos, void* dst, std::size_t n) {
        ++reads;
        fill(1, pos, dst, n);
        return true;
    };
    auto check = [&](U offset, bool expected) {
        bool ok = cache.read(1, offset, bytes.data(), bytes.size(), read, &hit);
        assert(ok && hit == expected);
        fill(1, offset, copy.data(), copy.size());
        assert(bytes == copy);
        bytes.fill(222);
    };
    check(0, false);
    check(0, true);
    check(1ull << 33, false);
    check(0, true);
    check(17, false);
    check(0, true);
    check(1ull << 33, false);
    assert(reads == 4);
    assert(other.read(1, 0, bytes.data(), bytes.size(), read, &hit) && !hit);
    assert(cache.read(1, 0, bytes.data(), 1023, read, &hit) && !hit);
    assert(cache.read(0, 0, bytes.data(), bytes.size(), read, &hit) && !hit);
    assert(cache.read(1, 0, nullptr, 0, read));
    assert(!cache.read(1, 0, nullptr, bytes.size(), read));
    assert(!cache.read(1, std::numeric_limits<U>::max(), bytes.data(), 1, read));
    assert(reads == 8);
    const auto top = std::numeric_limits<U>::max() - bytes.size();
    check(top, false);
    check(top, true);
    cache.trim(2047);
    assert(cache.usage().count == 1 && cache.usage().bytes == 1024);
    check(top, true);
    cache.trim();
    assert(!cache.usage().count && !cache.usage().bytes);
    check(top, false);
    check(top, false);
    cache.trim(2048);

    // Partial failures and exceptions never publish bytes.
    auto fail = [](U, void* d, std::size_t n) {
        std::memset(d, 42, n / 2);
        return false;
    };
    assert(!cache.read(1, 0, bytes.data(), bytes.size(), fail));
    try {
        cache.read(1, 0, bytes.data(), bytes.size(), [](U, void*, std::size_t) -> bool { throw 7; });
        assert(false);
    } catch (int n) {
        assert(n == 7);
    }
    assert(!cache.usage().count);
    // Try reentry while the source is servicing a miss. No stale admission.
    bool done = cache.read(1, 0, bytes.data(), bytes.size(), [&](U p, void* d, std::size_t n) {
        assert(cache.read(1, 1, copy.data(), copy.size(), read));
        cache.trim();
        cache.trim(2048);
        return read(p, d, n);
    });
    assert(done && !cache.usage().bytes);
    check(0, false);
    check(0, true);
}

void sizes() {
    constexpr auto max = vnr::ImageRanges<>::maximum;
    vnr::ImageRanges<1> cache(2 * max);
    std::vector<unsigned char> data(max + 1);
    bool hit;
    auto read = [](U pos, void* dst, std::size_t n) {
        fill(1, pos, dst, n);
        return true;
    };
    assert(cache.read(1, 0, data.data(), max, read, &hit) && !hit);
    assert(cache.read(1, 0, data.data(), max, read, &hit) && hit);
    assert(cache.read(1, 0, data.data(), max + 1, read, &hit) && !hit);
    assert(cache.read(1, 0, data.data(), 1400, read, &hit) && !hit);
    assert(cache.usage().count == 1 && cache.usage().bytes == 1400);
    assert(cache.read(1, 0, data.data(), max, read, &hit) && !hit);
}

void randomized() {
    const std::size_t cap = 15000;
    vnr::ImageRanges<7> cache(cap);
    std::mt19937 rng(5769);
    using Key = std::tuple<U, U, std::size_t>;
    std::list<Key> known;
    std::size_t used = 0, budget = cap;
    auto evict = [&] {
        while (known.size() > 7 || used > budget) {
            used -= std::get<2>(known.back());
            known.pop_back();
        }
    };
    std::array<unsigned char, 4096> buffer{}, ref{};
    int reused = 0;
    for (int i = 0; i < 24000; ++i) {
        if (rng() % 61 == 0) {
            budget = rng() % 24000;
            cache.trim(budget);
            evict();
        }
        U id = rng() % 4, offset = rng() % 3;
        std::size_t n = 512 * (1 + rng() % 8);
        Key key{id, offset, n};
        auto p = std::find(known.begin(), known.end(), key);
        bool seen = p != known.end(), ok = rng() % 17 != 0;
        bool hit;
        fill(id, offset, ref.data(), n);
        std::fill(buffer.begin(), buffer.end(), 198);
        bool got = cache.read(id, offset, buffer.data(), n, [&](U o, void* dst, std::size_t count) {
            assert(o == offset && count == n && !seen);
            if (ok)
                fill(id, o, dst, count);
            return ok;
        }, &hit);
        assert(got == (seen || ok) && hit == seen);
        if (got)
            assert(std::equal(ref.data(), ref.data() + n, buffer.data()));
        if (n < buffer.size())
            assert(buffer[n] == 198);
        if (hit) {
            ++reused;
            known.splice(known.begin(), known, p);
        } else if (ok && id && n >= 1024 && n <= budget) {
            used += n;
            known.push_front(key);
            evict();
        }
        auto live = cache.usage();
        assert(live.count == known.size() && live.bytes == used && live.budget == budget);
    }
    assert(reused > 500);
}

void workers() {
    vnr::ImageRanges<16> cache(16384);
    std::atomic<int> active{0};
    std::array<std::thread, 6> jobs;
    for (auto& worker : jobs)
        worker = std::thread([&] {
            Block dst{};
            assert(cache.read(8, 0, dst.data(), dst.size(), [&](U, void* d, std::size_t n) {
                active.fetch_add(1);
                while (active.load() != 6)
                    std::this_thread::yield();
                fill(8, 0, d, n);
                return true;
            }));
        });
    for (auto& worker : jobs)
        worker.join();
    assert(cache.usage().count == 1 && cache.usage().bytes == 1024);
    for (unsigned i = 0; i < jobs.size(); ++i)
        jobs[i] = std::thread([&, i] {
            std::mt19937 rng(399 + i);
            Block buffer{}, ref{};
            for (int step = 0; step < 4000; ++step) {
                if (!i && rng() % 23 == 0)
                    cache.trim(1024 * (rng() % 24));
                U id = 1 + rng() % 9, offset = rng() % 4;
                assert(cache.read(id, offset, buffer.data(), buffer.size(), [id](U p, void* d, std::size_t n) {
                    fill(id, p, d, n);
                    return true;
                }));
                fill(id, offset, ref.data(), ref.size());
                assert(buffer == ref);
                auto live = cache.usage();
                assert(live.bytes <= live.budget && live.bytes == 1024 * live.count && live.count <= 16);
            }
        });
    for (auto& worker : jobs)
        worker.join();
}
} // namespace

int main() {
    basic();
    sizes();
    randomized();
    workers();
}
