// Authoring tool only. Never linked into the Android or browser host.
// Receives one reviewed UTF-16LE module through stdin, not a network service.
#include "tjs_eval.h"
#include <charconv>
#include <iostream>
#include <string_view>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static bool number(std::string_view text, int& n) {
    const auto end = text.data() + text.size();
    const auto r = std::from_chars(text.data(), end, n);
    return r.ec == std::errc() && r.ptr == end;
}
int main(int argc, char** argv) {
    int first = 0, last = 0;
    if (argc != 4 || !number(argv[2], first) || !number(argv[3], last) ||
        std::abs(std::int64_t(last) - first) >= 1024)
        return 1;
    const std::string_view id(argv[1]);
    if (id.empty() || id.size() > 128)
        return 1;
    for (size_t i = 0; i < id.size(); ++i) {
        const char c = id[i];
        if ((c < 'A' || c > 'Z') && (c < 'a' || c > 'z') && !(i && ((c >= '0' && c <= '9') || c == '_')))
            return 1;
    }
#ifdef _WIN32
    if (_setmode(_fileno(stdin), _O_BINARY) == -1)
        return 1;
#endif
    std::u16string source;
    while (std::cin.peek() != EOF) {
        const int l = std::cin.get(), h = std::cin.get();
        if (h < 0 || !(l | h) || source.size() >= 131072)
            return 2;
        source.push_back(char16_t(l | (h << 8)));
    }
    if (source.empty() || std::cin.bad())
        return 2;
    for (int i = first;; i += first < last ? 1 : -1) {
        int value = 0;
        const int rc = vntjs::evaluate(source.c_str(), argv[1], i, value);
        if (rc) {
            std::cerr << argv[1] << "(" << i << ") " << (rc == 3 ? "expected int32" : "TJS2 failed")
                      << '\n';
            return rc;
        }
        std::cout << value << '\n';
        if (i == last)
            break;
    }
}
