#include "vn.h"
#include "contract.h"
#ifdef VN_TJS
#include "rules.h"
#endif
#include <array>
#include <charconv>
#include <chrono>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include <cstdlib>
#include <memory>
#include <stdexcept>

namespace {
using Bytes = std::vector<unsigned char>;
using Frame = std::array<unsigned, Size::VIEW>;
std::string hex(const Bytes& bytes) {
    constexpr char digits[] = "0123456789abcdef";
    std::string s;
    s.reserve(2 * bytes.size());
    for (unsigned char x : bytes) {
        s += digits[x >> 4];
        s += digits[x & 15];
    }
    return s;
}
bool unhex(const std::string& s, Bytes& bytes) {
    if (s.size() != 2 * bytes.size())
        return false;
    for (std::size_t i = 0; i < bytes.size(); ++i) {
        const char* p = s.data() + 2 * i;
        unsigned v = 0;
        if (std::from_chars(p, p + 2, v, 16).ptr != p + 2)
            return false;
        bytes[i] = static_cast<unsigned char>(v);
    }
    return true;
}
Bytes readFile(const char* path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file || file.tellg() < 0 || file.tellg() > Size::MAX_PROGRAM)
        throw std::runtime_error("bad file or size");
    Bytes data(static_cast<std::size_t>(file.tellg()));
    file.seekg(0);
    file.read(reinterpret_cast<char*>(data.data()), data.size());
    if (!file)
        throw std::runtime_error("cannot read file");
    return data;
}
unsigned word(const Bytes& b, unsigned n) {
    unsigned out = 0;
    for (int k = 3; k >= 0; --k)
        out = (out << 8) | b[4 * n + k];
    return out;
}
std::string text(const Bytes& b, unsigned id) {
    const auto table = Size::HEADER + Size::WORDS * word(b, 3) + id;
    return std::string(b.begin() + word(b, table), b.begin() + word(b, table + 1));
}
void display(const Frame& f, const Bytes& b) {
    switch (f[View::PHASE]) {
    case Phase::TITLE:
        std::cout << "[start]";
        break;
    case Phase::TEXT:
        std::cout << text(b, f[View::NAME]) << "  " << text(b, f[View::TEXT]) << "  [next]";
        break;
    case Phase::CHOICE:
        std::cout << text(b, f[View::TEXT]);
        for (unsigned i = 0; i < f[View::COUNT]; i++)
            std::cout << "\n  [pick " << i << "] " << text(b, f[View::OPTIONS + i]);
        break;
    case Phase::TIMER:
        std::cout << f[View::REMAIN] << " ms [tick ms / skip]";
        break;
    case Phase::HOST:
        std::cout << text(b, f[View::HOST]) << "(" << int(f[View::ARG]) << ") [reply integer]";
        break;
    default:
        std::cout << "[end]";
    }
    std::cout << '\n';
}
void dump(const Frame& f, unsigned code, unsigned pc, const std::string& extra) {
    std::cout << "{\"status\":" << code << ",\"pc\":" << pc << ",\"words\":[";
    for (std::size_t i = 0; i < f.size(); ++i) {
        if (i)
            std::cout << ',';
        std::cout << f[i];
    }
    std::cout << "],\"extra\":\"" << extra << "\"}\n" << std::flush;
}
} // namespace

int main(int argc, char** argv) try {
    if (argc < 2 || argc > 3) {
        std::cerr << "vnrun scene.vnb [--wire]\n";
        return 2;
    }
    const bool wire = argc == 3 && std::string(argv[2]) == "--wire";
    if (argc == 3 && !wire)
        return 2;
    const Bytes program = readFile(argv[1]);
    std::unique_ptr<void, decltype(&std::free)> mem(std::malloc(vn_size()), &std::free);
    void* m = mem.get();
    const unsigned status = vn_open(m, program.data(), static_cast<unsigned>(program.size()));
    if (status) {
        std::cerr << "program rejected " << status << " at " << vn_error_pc(m) << "\n";
        return 3;
    }
    Frame f{};
    Bytes slot(vn_save_size());
    bool saved = false;
    vn_view(m, f.data(), f.size());
    if (!wire) {
        std::cout << "VNRuntime / " << text(program, 1) << "  (save, load, log, quit)\n";
        display(f, program);
    }
    for (std::string line; std::getline(std::cin, line);) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "quit")
            break;
        unsigned res = 0;
        std::string extra;
        if (cmd == "save") {
            Bytes tmp(slot.size());
            res = vn_save(m, tmp.data(), static_cast<unsigned>(tmp.size()));
            if (!res) {
                slot.swap(tmp);
                saved = true;
                if (wire)
                    extra = hex(slot);
            }
        } else if (cmd == "load") {
            std::string value;
            in >> value;
            if (value.empty())
                res = saved ? vn_restore(m, slot.data(), static_cast<unsigned>(slot.size()))
                            : Fault::SAVE_FORMAT;
            else {
                Bytes tmp(slot.size());
                res = unhex(value, tmp) ? vn_restore(m, tmp.data(), static_cast<unsigned>(tmp.size()))
                                        : Fault::SAVE_FORMAT;
            }
        } else if (cmd == "log") {
            std::array<unsigned, 4 * Size::HISTORY> rows{};
            res = vn_history(m, rows.data(), rows.size());
            for (unsigned i = 0; i < 4 * f[View::HISTORY]; i += 4) {
                if (wire)
                    for (int k = 0; k < 4; k++)
                        extra += std::to_string(rows[i + k]) + " ";
                else
                    std::cout << text(program, rows[i]) << "  " << text(program, rows[i + 1]) << "\n";
            }
        } else if (cmd != "status") {
            unsigned op = 0, token = f[View::TOKEN];
            int value = 0;
            if (cmd == "event" && wire) {
                if (!(in >> op >> value >> token))
                    res = Fault::OPERAND;
            } else if (cmd == "start") {
                op = Action::START;
                in >> value;
            } else if (cmd == "next" || cmd.empty())
                op = Action::NEXT;
            else if (cmd == "skip")
                op = Action::SKIP;
            else if (cmd == "pick" || cmd == "reply" || cmd == "tick") {
                op = cmd == "pick" ? Action::PICK : cmd == "reply" ? Action::REPLY : Action::TICK;
                if (!(in >> value))
                    res = Fault::OPERAND;
            } else
                res = Fault::ORDER;
            if (!res)
                res = vn_event(m, op, value, token);
        }
        if (vn_view(m, f.data(), f.size()))
            return 4;
#ifdef VN_TJS
        if (!wire && !res) {
            int budget = 32;
            while (f[View::PHASE] == Phase::HOST) {
                const auto id = text(program, f[View::HOST]);
                int k = 0, result = 0;
                while (k < vn_rules_count() && vn_rule_name(k) != id)
                    ++k;
                if (!budget-- || vn_rule_result(k, int(f[View::ARG]), &result))
                    res = Fault::OPERAND;
                else
                    res = vn_event(m, Action::REPLY, result, f[View::TOKEN]);
                if (res)
                    vn_event(m, Action::CANCEL_HOST, 0, f[View::TOKEN]);
                if (vn_view(m, f.data(), f.size()))
                    return 4;
                if (res)
                    break;
            }
        }
#endif
        if (wire)
            dump(f, res, vn_error_pc(m), extra);
        else {
            if (res)
                std::cout << "error " << res << " at " << vn_error_pc(m) << "\n";
            display(f, program);
        }
    }
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 2;
}
