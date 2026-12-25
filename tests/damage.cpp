#include "vn_damage.h"
#include <algorithm>
#include <cassert>
#include <limits>

using vnframe::Rect;
using Gate = vnr::DamageGate;
int main() {
    Gate gate;
    int a = 1, b = 2, target = 3, other = 4;
    vnr::DisplayState s{};
    s.context = &a;
    s.texture = &b;
    s.image = 1;
    s.width = 2400;
    s.height = 1080;
    s.sourceWidth = 1920;
    s.sourceHeight = 1080;
    const float q[8] = {-0.8f, -1, -0.8f, 1, 0.8f, -1, 0.8f, 1};
    std::copy(q, q + 8, s.quad);
    vnr::PresentConditions steady{true, true, true, false, false};
    Rect w{20, 40, 40, 80};
    auto begin = [&] { return gate.begin(s, steady, &target, 1, w); };
    auto commit = [&] { gate.presented(s, &target, true); };
    auto r = Gate::viewport(s);
    assert(r.x0 == 240 && r.x1 == 2160 && r.y0 == 0 && r.y1 == 1080);
    assert(begin().scissor.empty());
    commit();
    auto c = begin().scissor;
    assert(c.x0 == 259 && c.y0 == 999 && c.x1 == 281 && c.y1 == 1041);
    assert(begin().scissor.empty()); // uncommitted
    commit();
    gate.invalidate();
    assert(begin().scissor.empty());
    commit();
    gate.presented(s, &target, false);
    assert(begin().scissor.empty());
    for (auto t : {static_cast<int*>(nullptr), &other}) {
        commit();
        assert(gate.begin(s, steady, t, 1, w).scissor.empty());
    }
    for (unsigned age : {0u, 2u, 3u, 0xffffffffu}) {
        commit();
        assert(gate.begin(s, steady, &target, age, w).scissor.empty());
    }
    for (unsigned flags = 0; flags < 32; ++flags) {
        vnr::PresentConditions input{bool(flags & 1), bool(flags & 2), bool(flags & 4), bool(flags & 8),
                                     bool(flags & 16)};
        commit();
        auto plan = gate.begin(s, input, &target, 1, w);
        assert(plan.aligned == (flags == 3 || flags == 7));
        assert(!plan.scissor.empty() == (flags == 7));
    }
    auto changed = [&](vnr::DisplayState t) {
        commit();
        assert(gate.begin(t, steady, &target, 1, w).scissor.empty());
    };
    auto t = s;
    t.context = nullptr;
    changed(t);
    t = s;
    t.texture = &a;
    changed(t);
    t = s;
    ++t.generation;
    changed(t);
    t = s;
    ++t.background;
    changed(t);
    t = s;
    ++t.image;
    changed(t);
    t = s;
    ++t.width;
    changed(t);
    t = s;
    ++t.sourceHeight;
    changed(t);
    for (unsigned i = 0; i < 8; ++i) {
        for (float bad :
             {0.01f, std::numeric_limits<float>::infinity(), std::numeric_limits<float>::quiet_NaN()}) {
            t = s;
            t.quad[i] += bad;
            assert(Gate::viewport(t).empty());
            changed(t);
        }
    }
    // Shift both edges half a pixel, preserving width. A size check alone
    // must not authorize point sampling at a different texel centre.
    t = s;
    for (unsigned i = 0; i < 8; i += 2)
        t.quad[i] += 1.f / s.width;
    assert(Gate::viewport(t).empty());
    t = s;
    t.width = std::numeric_limits<int>::max();
    assert(Gate::viewport(t).empty());
    for (Rect bad : {Rect{}, Rect{-1, 0, 1, 1}, Rect{0, 0, 1921, 1}, Rect{1, 2, 1, 2},
                     Rect{0, 0, 1920, 1080}, Rect{0, 0, 1919, 1081}}) {
        commit();
        assert(gate.begin(s, steady, &target, 1, bad).scissor.empty());
    }
    // Integer top/bottom letterboxes and writes on every texel of a small grid.
    s.width = 24;
    s.height = 16;
    s.sourceWidth = 12;
    s.sourceHeight = 8;
    for (int i = 0; i < 8; ++i)
        s.quad[i] = q[i] < 0 ? -.5f : .5f;
    for (int x = 0; x < 12; ++x)
        for (int y = 0; y < 8; ++y)
            for (int dx = 1; dx <= 12 - x; ++dx)
                for (int dy = 1; dy <= 8 - y; ++dy) {
                    Rect input{x, y, x + dx, y + dy};
                    commit();
                    auto clip = gate.begin(s, steady, &target, 1, input).scissor;
                    if (dx * dy == 1)
                        assert(!clip.empty());
                    if (clip.empty())
                        continue;
                    assert(Gate::viewport(s).contains(clip));
                    Rect expected{6 + x, 12 - y - dy, 6 + x + dx, 12 - y};
                    assert(clip.contains(expected));
                }
}
