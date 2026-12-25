#pragma once
#include "vn_frame.h"
#include "vn_present.h"
#include <cmath>

namespace vnr {
// A single 1:1 scene in a viewport, exclusive target ownership. Host supplies
// the union of actual texture writes since its previous presentation.
// Buffer age 1 means *this back buffer* contains the last complete frame.
// A retained front buffer alone does not imply this, especially after a swap.
class DamageGate {
    using Rect = vnframe::Rect;
    DisplayState last_{};
    const void* target_ = nullptr;
    bool armed_ = false;

    static bool edge(float normalized, int size, int& pixel) noexcept {
        const double p = (1.0 + double(normalized)) * size * 0.5;
        if (!(p >= 0 && p <= size))
            return false; // also rejects NaN
        pixel = int(p + 0.5);
        return std::abs(p - pixel) <= 0.0005;
    }

  public:
    struct Plan {
        bool aligned = false;
        Rect scissor{}; // bottom-left framebuffer coordinates, empty = full redraw
    };

    void invalidate() noexcept { armed_ = false; }

    // A valid mapping has exact sample centres, no rotation or scaling.
    // Quad order follows UVs (0,1), (0,0), (1,1), (1,0).
    static Rect viewport(const DisplayState& s) noexcept {
        const auto* q = s.quad;
        if (!s.valid() || s.width > 65536 || s.height > 65536 || q[0] != q[2] || q[4] != q[6] ||
            q[1] != q[5] || q[3] != q[7])
            return {};
        Rect r{};
        if (!edge(q[0], s.width, r.x0) || !edge(q[1], s.height, r.y0) || !edge(q[4], s.width, r.x1) ||
            !edge(q[3], s.height, r.y1) || r.x1 - r.x0 != s.sourceWidth || r.y1 - r.y0 != s.sourceHeight)
            return {};
        return r;
    }

    Plan begin(const DisplayState& view, PresentConditions c, const void* target, unsigned age,
               Rect writes) noexcept {
        const bool prior = armed_;
        invalidate(); // abandon, exception or failed swap must disarm the next frame
        if (!target || !c.retained || !c.paced || c.external || c.requested)
            return {};
        const Rect r = viewport(view);
        if (r.empty())
            return {};
        Plan result{true, {}};
        const Rect bounds{0, 0, view.sourceWidth, view.sourceHeight};
        if (!prior || age != 1 || target != target_ || !last_.matches(view) || !c.changed ||
            writes.empty() || !bounds.contains(writes))
            return result;
        // Flip the upload's top-left Y, then allow a one-texel filter halo.
        const auto clip = vnframe::intersect(
            r, {r.x0 + writes.x0 - 1, r.y1 - writes.y1 - 1, r.x0 + writes.x1 + 1, r.y1 - writes.y0 + 1});
        if (clip.area() * 4 < r.area() * 3)
            result.scissor = clip;
        return result;
    }

    // Commit only after a successful swap of an eligible frame without
    // external content. Context loss, target recreation, lifecycle events,
    // and changes of ownership also require an explicit invalidate().
    void presented(const DisplayState& view, const void* target, bool succeeded) noexcept {
        armed_ = succeeded && target && view.valid();
        if (armed_) {
            last_ = view;
            target_ = target;
        }
    }
};
} // namespace vnr
