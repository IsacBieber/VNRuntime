#include "vn_stripes.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cassert>
#include <cstdint>
#include <limits>
#include <thread>
#include <vector>

template <unsigned Workers> void check() {
    vnr::Stripes<Workers> team;
    const auto empty = [](std::size_t, std::size_t) noexcept { assert(false); };
    assert(team.run(0, empty) == 0);
    std::atomic<unsigned> batches{0};
    auto run = [&](unsigned seed) {
        for (unsigned i = 0; i < 420; ++i) {
            const std::size_t n = 1 + (seed + 137 * i) % 2053;
            std::vector<int> values(n, -1);
            std::atomic<unsigned> calls{0};
            const auto task = [&](std::size_t lo, std::size_t hi) noexcept {
                assert(lo < hi && hi <= n);
                ++calls;
                for (auto k = lo; k < hi; ++k) {
                    assert(values[k] == -1);
                    values[k] = int(k + seed + i);
                }
            };
            auto count = team.run(n, task);
            assert(count == calls && count >= 1 && count <= Workers + 1);
            for (unsigned k = 0; k < n; ++k)
                assert(values[k] == int(k + seed + i));
            ++batches;
        }
    };
    std::atomic<std::size_t> covered{0};
    auto n = std::numeric_limits<std::size_t>::max();
    const auto lanes = team.run(n, [&](std::size_t a, std::size_t b) noexcept {
        assert(a < b);
        covered += b - a;
        auto nested =
            team.run(17, [](std::size_t lo, std::size_t hi) noexcept { assert(!lo && hi == 17); });
        assert(nested == 1);
    });
    assert(covered == n && lanes >= 1 && lanes <= Workers + 1);
    std::thread t1(run, 1), t2(run, 13);
    run(19);
    t1.join();
    t2.join();
    assert(batches == 1260);
}
int main() {
    for (int i = 0; i < 4; ++i) {
        check<1>();
        check<2>();
        check<3>();
    }
}
