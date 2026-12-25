#include "rules.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <thread>
#include <vector>

int vn_rule_cold(int k, int input, int* result);
using Invoke = int (*)(int, int, int*);
namespace {
constexpr int expected[] = {13, 19, 25, 13, 19, 25};
bool correct(Invoke invoke, int arg) {
    int value = 0;
    return invoke(0, arg, &value) == 0 && value == expected[arg];
}
double median(Invoke invoke, int iterations) {
    using clock = std::chrono::steady_clock;
    std::vector<double> times;
    for (int batch = 0; batch < 9; ++batch) {
        const auto start = clock::now();
        for (int i = 0; i < iterations; ++i)
            if (!correct(invoke, i % 6))
                throw std::runtime_error("rule mismatch");
        const auto ms = std::chrono::duration<double, std::micro>(clock::now() - start).count();
        times.push_back(ms / iterations);
    }
    std::sort(times.begin(), times.end());
    return times[times.size() / 2];
}
} // namespace
int main() {
    std::vector<std::thread> workers;
    std::atomic<int> errors{0};
    for (int i = 0; i < 6; ++i)
        workers.emplace_back([&, i] {
            for (int n = 0; n < 300; ++n)
                if (!correct(vn_rule_result, (n + i) % 6))
                    ++errors;
        });
    for (auto& t : workers)
        t.join();
    int unchanged = -456;
    if (errors || vn_rules_audit() || vn_rule_result(0, -1, &unchanged) != 2 ||
        vn_rule_result(0, 6, &unchanged) != 2 || vn_rule_result(0, 1, nullptr) != 1 || unchanged != -456)
        return 1;
    const auto cold = median(vn_rule_cold, 60);
    const auto hit = median(vn_rule_result, 60000);
    std::cout << "{\"unit\":\"us per native lookup\",\"batches\":9,\"coldCallsPerBatch\":60,"
                 "\"hitCallsPerBatch\":60000,\"parallelCalls\":1800,\"cold\":"
              << cold << ",\"hit\":" << hit << "}\n";
}
