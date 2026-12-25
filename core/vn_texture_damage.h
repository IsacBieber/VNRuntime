#pragma once
#include "vn_buffer_age.h"
#include "vn_present.h"

namespace vnr {
// Repaint one complete, axis-aligned texture under a stable transform. The
// caller accounts for every write and any non-scene layer. This class never
// suppresses an input, timer, audio callback, draw notification or swap.
//
// Source damage is top-left. Output scissor and viewport are bottom-left.
// The sampler must use the entire clamped texture, at level zero, with no
// footprint larger than bilinear plus the caller's explicit texel error bound.
class TextureDamage {
  public:
    using Rect = vnframe::Rect;
    using Damage = BufferHistory::Damage;
    using Kind = BufferHistory::Kind;
    using Surface = BufferHistory::Surface;

  private:
    BufferHistory history_;
    DisplayState last_{};
    bool valid_ = false, pending_ = false;

    static bool edge(float value, int extent, int& out) noexcept {
        const double pixel = (1.0 + static_cast<double>(value)) * extent * 0.5;
        if (!(pixel >= 0 && pixel <= extent))
            return false;
        out = static_cast<int>(pixel + 0.5);
        return pixel - out <= 0.0005 && out - pixel <= 0.0005;
    }

    static int lower(int v, int pad, int src, int dst) noexcept {
        const auto at = vnframe::maxCoord(0, v - pad);
        return static_cast<int>(vnframe::Area(at) * dst / src);
    }
    static int upper(int v, int pad, int src, int dst) noexcept {
        const auto at = vnframe::minCoord(src, v + pad);
        return static_cast<int>((vnframe::Area(at) * dst + src - 1) / src);
    }

  public:
    void invalidate() noexcept {
        history_.invalidate();
        valid_ = pending_ = false;
    }

    // Only accept unrotated, on-screen quads with integer pixel edges.
    // A viewport may be scaled, non-square or letterboxed.
    static Rect viewport(const DisplayState& s) noexcept {
        const auto* q = s.quad;
        Rect v{};
        if (!s.valid() || s.width > 65536 || s.height > 65536 || s.sourceWidth > 65536 ||
            s.sourceHeight > 65536 || q[0] != q[2] || q[4] != q[6] || q[1] != q[5] ||
            q[3] != q[7] || !edge(q[0], s.width, v.x0) || !edge(q[1], s.height, v.y0) ||
            !edge(q[4], s.width, v.x1) || !edge(q[3], s.height, v.y1) || v.empty())
            return {};
        return v;
    }

    // Round outwards in integer arithmetic. One extra destination pixel
    // covers rounding at the integer viewport edge. An invalid source range,
    // geometry or unknown precision always means the whole target.
    static Damage project(const DisplayState& s, Damage change, unsigned errorTexels) noexcept {
        const Rect v = viewport(s);
        if (v.empty() || errorTexels > 64)
            return {};
        if (change.kind == Kind::Unchanged && change.bounds.empty())
            return Damage::unchanged();
        const auto r = change.bounds;
        const int sw = s.sourceWidth, sh = s.sourceHeight;
        if (change.kind != Kind::Region || r.empty() || !Rect{0, 0, sw, sh}.contains(r))
            return {};
        const int dw = v.x1 - v.x0, dh = v.y1 - v.y0;
        const int pad = 1 + static_cast<int>(errorTexels);
        Rect box{v.x0 + lower(r.x0, pad, sw, dw) - 1, v.y1 - upper(r.y1, pad, sh, dh) - 1,
                 v.x0 + upper(r.x1, pad, sw, dw) + 1, v.y1 - lower(r.y0, pad, sh, dh) + 1};
        // Include the outside guard at non-fullscreen edges as well.
        box = vnframe::intersect(box, {0, 0, s.width, s.height});
        return Damage::region(box);
    }

    Damage begin(const DisplayState& s, Surface target, unsigned age, Damage change,
                 unsigned errorTexels) noexcept {
        if (!target.owned || !target.identity || target.width != s.width ||
            target.height != s.height || viewport(s).empty() || errorTexels > 64) {
            invalidate();
            return {};
        }
        if (!valid_ || pending_ || !s.matches(last_))
            history_.invalidate();
        valid_ = false;
        pending_ = true;
        last_ = s;
        return history_.begin(target, age, project(s, change, errorTexels));
    }
    void presented(bool success) noexcept {
        valid_ = pending_ && success;
        history_.presented(valid_);
        pending_ = false;
    }
};
} // namespace vnr
