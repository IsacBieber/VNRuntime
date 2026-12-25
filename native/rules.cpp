// Optional trusted TJS2 backend. No script or expression arrives from WebView.
// Every new (rule, input) runs in an isolated VM and must echo the reviewed
// pure-function contract. No VM or script object survives an invocation.
#include "tjs_eval.h"
#include <cstdint>
#include <bitset>
#include <mutex>
#include <vector>
#include "rules.h"

namespace {
struct Rule {
    const char* id;
    const char16_t* source;
    int base;
    std::vector<int> expected;
    // Same bound as tools/rules.py. Access is serialized with TJS initialization.
    mutable std::bitset<1024> verified{};
};
#include "vnrules.inc"
std::mutex lock;
int lookup(int k, int input, int* result, bool useCache) {
    if (!result || !vn_rule_name(k))
        return 1;
    const Rule& f = entries[k];
    const auto i = std::int64_t(input) - f.base;
    if (i < 0 || i >= static_cast<std::int64_t>(f.expected.size()) ||
        i >= static_cast<std::int64_t>(f.verified.size()))
        return 2;
    std::lock_guard<std::mutex> guard(lock);
    if (useCache && f.verified[i]) {
        *result = f.expected[i];
        return 0;
    }
    f.verified.reset(i);
    int actual = 0;
    const int rc = vntjs::evaluate(f.source, f.id, input, actual);
    if (rc || actual != f.expected[i])
        return rc ? rc : 3;
    *result = actual;
    f.verified.set(i);
    return 0;
}
} // namespace
int vn_rules_count() { return int(std::size(entries)); }
const char* vn_rule_name(int k) { return (k >= 0 && k < vn_rules_count()) ? entries[k].id : nullptr; }
int vn_rule_result(int k, int input, int* result) { return lookup(k, input, result, true); }
int vn_rules_audit() {
    int result = 0;
    for (int k = 0; k < vn_rules_count(); ++k) {
        const Rule& f = entries[k];
        for (unsigned j = 0; j < f.expected.size(); ++j)
            if (lookup(k, f.base + int(j), &result, false))
                return 1;
    }
    return 0;
}
#ifdef VN_RULE_PROBE
int vn_rule_cold(int k, int input, int* result) { return lookup(k, input, result, false); }
#endif
