#include "vn_texture_damage.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cmath>
#include <limits>
#include <random>
#include <vector>

namespace {
using Engine = vnr::TextureDamage;
using Kind = Engine::Kind;
using Damage = Engine::Damage;
using Rect = Engine::Rect;
using State = vnr::DisplayState;
int owner, texture;
State scene(int sw, int sh, int w, int h, Rect r) {
    State s;
    s.sourceWidth = sw;
    s.sourceHeight = sh;
    s.width = w;
    s.height = h;
    s.context = &owner;
    s.texture = &texture;
    s.image = 1;
    auto edge = [](int v, int size) { return static_cast<float>(2.0 * v / size - 1.0); };
    s.quad[0] = s.quad[2] = edge(r.x0, w);
    s.quad[1] = s.quad[5] = edge(r.y0, h);
    s.quad[4] = s.quad[6] = edge(r.x1, w);
    s.quad[3] = s.quad[7] = edge(r.y1, h);
    return s;
}

void guards() {
    State s = scene(1920, 1080, 2800, 1840, {0, 132, 2800, 1707});
    Rect v = Engine::viewport(s);
    assert(v.y0 == 132 && v.x1 == 2800 && v.y1 == 1707);
    auto small = Damage::region({0, 0, 6, 1});
    auto change = Engine::project(s, small, 2);
    assert(change.kind == Kind::Region && change.bounds.contains({0, 1706, 8, 1707}));
    assert(change.bounds.area() < 200);
    auto wrong = [&](State t) {
        assert(Engine::viewport(t).empty());
        assert(Engine::project(t, small, 0).kind == Kind::Full);
    };
    auto b = s;
    b.quad[2] = 1;
    wrong(b);
    b = s;
    b.quad[1] = b.quad[5] = std::numeric_limits<float>::quiet_NaN();
    wrong(b);
    b.quad[1] = b.quad[5] = -1.2f;
    wrong(b);
    b = s;
    b.quad[0] = b.quad[2] = 1;
    wrong(b);
    b = s;
    b.width = 65537;
    wrong(b);
    b = s;
    b.quad[4] = b.quad[6] = 0.1001f;
    wrong(b);
    b = s;
    b.sourceHeight = std::numeric_limits<int>::max();
    wrong(b);
    assert(Engine::project(s, small, 65).kind == Kind::Full);
    assert(Engine::project(s, Damage::region({0, 0, 1921, 1}), 0).kind == Kind::Full);
    assert(Engine::project(s, Damage::region({1, 2, 1, 3}), 1).kind == Kind::Full);
    auto huge = scene(65536, 65536, 65536, 65536, {0, 0, 65536, 65536});
    auto edge = Engine::project(huge, Damage::region({65535, 0, 65536, 1}), 64);
    assert(edge.kind == Kind::Region && edge.bounds.contains({65535, 65535, 65536, 65536}));

    Engine engine;
    Engine::Surface surface{&owner, 0, s.width, s.height, true};
    auto draw = [&](unsigned age, Damage input, Kind expected, bool ok = true) {
        assert(engine.begin(s, surface, age, input, 3).kind == expected);
        engine.presented(ok);
    };
    draw(1, small, Kind::Full);
    draw(1, small, Kind::Region);
    draw(2, Damage::unchanged(), Kind::Region);
    draw(2, Damage::unchanged(), Kind::Unchanged);
    ++s.generation;
    draw(1, small, Kind::Full);
    draw(1, small, Kind::Region, false);
    draw(1, small, Kind::Full);
    surface.owned = false;
    draw(1, small, Kind::Full);
    surface.owned = true;
    draw(1, small, Kind::Full);
    draw(0, small, Kind::Full);
    draw(1, small, Kind::Region);
    ++s.background;
    draw(1, small, Kind::Full);
    ++s.image;
    draw(1, small, Kind::Full);
    assert(engine.begin(s, surface, 1, small, 2).kind == Kind::Region);
    draw(1, small, Kind::Full); // previous plan abandoned
    ++surface.generation;
    draw(1, small, Kind::Full);
    ++surface.height;
    draw(1, small, Kind::Full);
    --surface.height;
    draw(1, small, Kind::Full);
    draw(1, small, Kind::Region);
    engine.invalidate();
    draw(1, small, Kind::Full);
}

// Pick an output sample, then choose one of the four source texels it
// depends on, including a per-axis perturbation in normalized sampling.
void coverage() {
    std::mt19937 gen(182101);
    auto between = [&](int n) { return static_cast<int>(gen() % static_cast<unsigned>(n)); };
    for (int i = 0; i < 150000; ++i) {
        const int sw = between(65536) + 1, sh = between(65536) + 1;
        const int w = between(8000) + 1, h = between(8000) + 1;
        const int x0 = between(w), y0 = between(h);
        const int dw = between(w - x0) + 1, dh = between(h - y0) + 1;
        const auto s = scene(sw, sh, w, h, {x0, y0, x0 + dw, y0 + dh});
        const int x = between(dw), y = between(dh), error = between(65);
        auto texel = [&](int t, int src, int dst) {
            const double d = (between(201) - 100) * (error / 100.0);
            const double u = (t + 0.5) * src / dst + d;
            const int k = static_cast<int>(std::floor(u - 0.5)) + between(2);
            return std::clamp(k, 0, src - 1);
        };
        const int a = texel(x, sw, dw), b = texel(dh - 1 - y, sh, dh);
        auto change = Engine::project(s, Damage::region({a, b, a + 1, b + 1}), error);
        assert(change.kind == Kind::Region);
        assert(change.bounds.contains({x0 + x, y0 + y, x0 + x + 1, y0 + y + 1}));
        assert((Rect{0, 0, w, h}.contains(change.bounds)));
    }
}

void rings() {
    std::mt19937 gen(70277);
    constexpr int width = 81, height = 51, sw = 38, sh = 57;
    const Rect box{4, 8, 76, 47};
    const auto view = scene(sw, sh, width, height, box);
    const Engine::Surface surface{&owner, 0, width, height, true};
    Engine engine;
    std::array<unsigned char, sw * sh> input{};
    auto tap = [&](int x, int y) {
        return input[std::clamp(y, 0, sh - 1) * sw + std::clamp(x, 0, sw - 1)];
    };
    auto pixel = [&](int x, int y) {
        if (!box.contains({x, y, x + 1, y + 1}))
            return -1;
        const double tx = (x + 0.5 - box.x0) * sw / (box.x1 - box.x0) - .5;
        const double ty = (box.y1 - y - 0.5) * sh / (box.y1 - box.y0) - .5;
        const int a = static_cast<int>(std::floor(tx)), b = static_cast<int>(std::floor(ty));
        const double u = tx - a, v = ty - b;
        return static_cast<int>(0.5 + (1-u)*(1-v)*tap(a,b) + u*(1-v)*tap(a+1,b)
            + (1-u)*v*tap(a,b+1) + u*v*tap(a+1,b+1));
    };
    std::array<std::array<int, width * height>, 4> buffers{};
    std::array<unsigned, 4> last{};
    int partial = 0, empty = 0;
    for (unsigned frame = 1; frame <= 2500; ++frame) {
        const unsigned index = gen() % buffers.size();
        auto& buffer = buffers[index];
        unsigned age = last[index] ? frame - last[index] : 0;
        if (!(gen() % 17)) {
            age = 0;
            buffer.fill(-17);
        }
        Damage incoming = Damage::unchanged();
        if (gen() % 3) {
            const int x = gen() % sw, y = gen() % sh;
            input[y * sw + x] = static_cast<unsigned char>(gen());
            incoming = Damage::region({x,y,x+1,y+1});
        }
        auto p = engine.begin(view, surface, age, incoming, 0);
        partial += p.kind == Kind::Region;
        empty += p.kind == Kind::Unchanged;
        for (int i = 0; i < width * height; ++i) {
            const int x = i % width, y = i / width;
            const auto color = pixel(x, y);
            if (p.kind == Kind::Full || (p.kind == Kind::Region && p.bounds.contains({x,y,x+1,y+1})))
                buffer[i] = color;
            assert(buffer[i] == color);
        }
        engine.presented(true);
        last[index] = frame;
    }
    assert(partial > 900 && empty > 150);
}
} // namespace

int main() {
    guards();
    coverage();
    rings();
}
