#include "vn_present.h"
#include <cassert>
#include <limits>

int main() {
    vnr::PresentGate gate;
    vnr::DisplayState s{};
    int first = 1, second = 2;
    s.context = &first; s.texture = &second; s.image = 1;
    s.width = s.sourceWidth = 1920; s.height = s.sourceHeight = 1080;
    vnr::PresentConditions steady{true, true, false, false, false};
    assert(!gate.retain(s, steady));
    gate.presented(s, steady, true);
    for (unsigned i = 0; i < gate.maxConsecutive; ++i) assert(gate.retain(s, steady));
    assert(!gate.retain(s, steady));
    assert(!gate.retain(s, steady));
    gate.presented(s, steady, false);
    assert(!gate.retain(s, steady));
    gate.presented(s, steady, true);
    gate.invalidate();
    assert(!gate.retain(s, steady));
    for (unsigned flags = 0; flags < 32; ++flags) {
        vnr::PresentConditions c{bool(flags&1),bool(flags&2),bool(flags&4),bool(flags&8),bool(flags&16)};
        gate.presented(s, steady, true);
        assert(gate.retain(s, c) == (flags == 3));
        gate.presented(s, c, true);
        assert(gate.retain(s, steady) == (flags == 3 || flags == 7));
    }
    auto blocked = [&](vnr::DisplayState t) {
        gate.presented(s, steady, true);
        assert(!gate.retain(t, steady));
        assert(!gate.retain(s, steady));
    };
    auto t = s; t.context = nullptr; blocked(t);
    t = s; t.texture = s.context; blocked(t);
    t = s; ++t.background; blocked(t);
    t = s; ++t.generation; blocked(t);
    t = s; ++t.width; blocked(t);
    t = s; ++t.height; blocked(t);
    t = s; ++t.sourceWidth; blocked(t);
    t = s; ++t.sourceHeight; blocked(t);
    t = s; ++t.image; blocked(t);
    for (unsigned i = 0; i < 8; ++i) {
        t = s; t.quad[i] = 1.0f; blocked(t);
    }
    t = s; t.quad[7] = std::numeric_limits<float>::quiet_NaN(); blocked(t);
    t = s; t.image = 0; gate.presented(t, steady, true);
    assert(!gate.retain(t, steady));
}
