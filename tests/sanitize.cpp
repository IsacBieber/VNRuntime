// Offline integrity and transactional tests of the program and save formats.
// Input is generated from the two original samples by tools/examples.mjs.
#include "contract.h"
#include "vn.h"
#include <array>
#include <cassert>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <vector>

using Bytes = std::vector<unsigned char>;
using Frame = std::array<unsigned, Size::VIEW>;
static unsigned seed = 0x62340811;
unsigned nextValue() {
    seed ^= seed << 13;
    seed ^= seed >> 17;
    seed ^= seed << 5;
    return seed;
}
void writeWord(Bytes& b, unsigned off, unsigned value) {
    assert(b.size() >= 4 * (off + 1));
    for (unsigned j = 0; j < 4; ++j)
        b[4 * off + j] = static_cast<unsigned char>(value >> (8 * j));
}
void integrity(Bytes& b) {
    static const auto table = [] {
        std::array<unsigned, 256> data{};
        for (unsigned i = 0; i < 256; i++) {
            unsigned k = i;
            for (int n = 0; n < 8; n++)
                k = (k >> 1) ^ ((k & 1) ? 0xedb88320u : 0);
            data[i] = k;
        }
        return data;
    }();
    unsigned x = ~0u;
    for (unsigned i = 0; i < b.size(); i++) {
        if (i < 20 || i >= 24)
            x = (x >> 8) ^ table[(x ^ b[i]) & 255];
    }
    writeWord(b, 5, ~x);
}
void change(Bytes& b, unsigned trial) {
    switch (trial % 4) {
    case 0: {
        const unsigned i = nextValue() % b.size();
        b[i] ^= 1u << (nextValue() % 8);
        break;
    }
    case 1:
        writeWord(b, nextValue() % (b.size() / 4), nextValue());
        break;
    case 2:
        writeWord(b, nextValue() % (b.size() / 4), nextValue() % 64);
        break;
    default: {
        const unsigned at = nextValue() % b.size();
        b.resize(at);
        if (at >= 32)
            writeWord(b, 2, at);
        break;
    }
    }
    if (trial % 7 != 1 && b.size() >= 32)
        integrity(b);
}

struct Instance {
    alignas(8) unsigned char data[16384]{};
    Instance() { assert(sizeof(data) >= vn_size()); }
    Frame frame() const {
        Frame f{};
        assert(vn_view(data, f.data(), f.size()) == 0);
        assert(f[View::PHASE] <= Phase::HOST && f[View::COUNT] <= Size::OPTIONS);
        assert(f[View::HISTORY] <= Size::HISTORY && f[View::SFX_COUNT] <= Size::EFFECTS);
        assert(f[View::DEPTH] <= Size::DEPTH && f[View::TOKEN]);
        return f;
    }
    bool drive(unsigned rounds) {
        for (unsigned i = 0; i < rounds; i++) {
            const auto f = frame();
            const auto token = f[View::TOKEN];
            std::array<unsigned, 4 * Size::HISTORY> history{};
            assert(!vn_history(data, history.data(), history.size()));
            assert(vn_event(data, Action::NEXT, 0, token + 1) == Fault::STALE);
            assert(frame() == f);
            unsigned op = Action::START;
            int value = 1;
            switch (f[View::PHASE]) {
            case Phase::TITLE:
                break;
            case Phase::TEXT:
                op = Action::NEXT;
                break;
            case Phase::TIMER:
                op = Action::TICK;
                value = std::max(1u, f[View::REMAIN] / 2);
                break;
            case Phase::CHOICE:
                assert(f[View::COUNT]);
                assert(vn_event(data, Action::PICK, -1, token) == Fault::OPTION);
                op = Action::PICK;
                value = nextValue() % f[View::COUNT];
                break;
            case Phase::HOST:
                op = Action::REPLY;
                value = 19;
                break;
            case Phase::END:
                return true;
            default:
                std::abort();
            }
            if (vn_event(data, op, value, token) != 0) {
                assert(f == frame());
                return false;
            }
        }
        return false;
    }
};

int main(int argc, char** argv) {
    assert(argc >= 2);
    unsigned badPrograms = 0, badSaves = 0, programs = 0, saves = 0, events = 0;
    for (int i = 1; i < argc; i++) {
        std::ifstream input(argv[i], std::ios::binary);
        Bytes base((std::istreambuf_iterator<char>(input)), {});
        assert(!base.empty());
        Instance live;
        assert(!vn_open(live.data, base.data(), base.size()));
        assert(!vn_event(live.data, Action::START, 43, live.frame()[View::TOKEN]));
        Bytes snapshot(vn_save_size());
        assert(!vn_save(live.data, snapshot.data(), snapshot.size()));
        for (unsigned j = 0; j < 8000; j++) {
            auto b = base;
            change(b, j);
            Instance candidate;
            ++programs;
            if (vn_open(candidate.data, b.data(), b.size()))
                ++badPrograms;
            else
                candidate.drive(35);

            auto record = snapshot;
            change(record, j);
            ++saves;
            const auto f = live.frame();
            const auto code = vn_validate_save(live.data, record.data(), record.size());
            assert(f == live.frame());
            assert(code == vn_restore(live.data, record.data(), record.size()));
            if (code) {
                ++badSaves;
                assert(f == live.frame());
                Bytes unchanged(vn_save_size());
                assert(!vn_save(live.data, unchanged.data(), unchanged.size()));
                assert(unchanged == snapshot);
            } else {
                live.drive(3);
                assert(!vn_restore(live.data, snapshot.data(), snapshot.size()));
            }
            const auto start = live.frame();
            const int n = static_cast<int>(nextValue());
            unsigned err = vn_event(live.data, nextValue() % 16, n, start[View::TOKEN]);
            if (err)
                assert(start == live.frame());
            else
                assert(!vn_restore(live.data, snapshot.data(), snapshot.size()));
            ++events;
        }
        assert(live.drive(200));
    }
    std::cout << "{\"seed\":\"62340811\",\"programs\":" << programs
              << ",\"programRejected\":" << badPrograms << ",\"snapshots\":" << saves
              << ",\"snapshotRejected\":" << badSaves << ",\"actions\":" << events << "}\n";
}
