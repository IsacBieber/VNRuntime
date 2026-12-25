// A CPU-only benchmark. The caller creates N distinct SAY lines plus a loop.
#include "vn.h"
#include "contract.h"
#include <array>
#include <algorithm>
#include <cassert>
#include <chrono>
#include <fstream>
#include <iostream>
#include <vector>

using Clock = std::chrono::steady_clock;
template <class F> double median(unsigned n, F task) {
    std::array<double, 7> samples;
    for (auto& sample : samples) {
        const auto start = Clock::now();
        for (unsigned i = 0; i < n; i++)
            task();
        sample = std::chrono::duration<double, std::micro>(Clock::now() - start).count() / n;
    }
    std::sort(samples.begin(), samples.end());
    return samples[3];
}
int main(int argc, char** argv) {
    assert(argc == 2);
    std::ifstream stream(argv[1], std::ios::binary);
    using Bytes = std::vector<unsigned char>;
    Bytes tape((std::istreambuf_iterator<char>(stream)), {}), save(vn_save_size());
    std::vector<unsigned long long> memory((vn_size() + 7) / 8);
    auto ptr = memory.data();
    std::array<unsigned, Size::VIEW> frame{};
    const auto open = median(2, [&] { assert(!vn_open(ptr, tape.data(), tape.size())); });
    assert(!vn_event(ptr, Action::START, 7, 1));
    unsigned token = 2;
    const auto next = median(60000, [&] { assert(!vn_event(ptr, Action::NEXT, 0, token++)); });
    const auto view = median(60000, [&] { assert(!vn_view(ptr, frame.data(), frame.size())); });
    assert(frame[View::TOKEN] == token && frame[View::HISTORY] == Size::HISTORY);
    const auto capture = median(500, [&] { assert(!vn_save(ptr, save.data(), save.size())); });
    const auto restore = median(500, [&] { assert(!vn_restore(ptr, save.data(), save.size())); });
    std::cout << "{\"openUs\":" << open << ",\"advanceUs\":" << next << ",\"viewUs\":" << view
              << ",\"captureUs\":" << capture << ",\"restoreUs\":" << restore
              << ",\"sessionBytes\":" << vn_size() << ",\"snapshotBytes\":" << vn_save_size() << "}\n";
}
