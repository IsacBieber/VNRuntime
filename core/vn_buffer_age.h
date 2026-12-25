#pragma once

#include "vn_frame.h"
#include <array>
#include <cstdint>

namespace vnr {
// One owner and one sequence of successful swaps per surface. The host owns
// the proof of pixel ownership, target identity, pacing and damage bounds.
// Supply damage in framebuffer coordinates *relative to the previous image*,
// never relative to the older back buffer the host is about to repair.
class BufferHistory {
  public:
    using Rect = vnframe::Rect;
    static constexpr unsigned limit = 4;
    struct Surface {
        const void* identity = nullptr;
        std::uint64_t generation = 0;
        int width = 0, height = 0;
        bool owned = false;
    };
    enum class Kind { Full, Region, Unchanged };
    struct Damage {
        Kind kind = Kind::Full;
        Rect bounds{};

        static Damage region(Rect r) noexcept { return {Kind::Region, r}; }
        static Damage unchanged() noexcept { return {Kind::Unchanged, {}}; }
    };

  private:
    Surface surface_{};
    // Only the last limit - 1 transitions are needed for a repair. 'known_'
    // also counts the oldest valid completed image, up to the supported age.
    std::array<Rect, limit - 1> recent_{};
    unsigned known_ = 0;
    Rect pending_{};
    bool open_ = false;

  public:
    BufferHistory() = default;
    BufferHistory(const BufferHistory&) = delete;
    BufferHistory& operator=(const BufferHistory&) = delete;

    void invalidate() noexcept {
        known_ = 0;
        open_ = false;
    }

    // Query the age before modifying the target. If unavailable, pass zero.
    // On Unchanged the host still services input and submits a paced swap.
    // No region is permission to skip the simulation or a required swap.
    Damage begin(Surface s, unsigned age, Damage delta) noexcept {
        if (open_ || s.identity != surface_.identity || s.generation != surface_.generation ||
            s.width != surface_.width || s.height != surface_.height)
            invalidate();
        if (!s.identity || !s.owned || s.width <= 0 || s.height <= 0 ||
            s.width > 65536 || s.height > 65536) {
            invalidate();
            return {};
        }
        surface_ = s;
        const Rect full{0, 0, s.width, s.height};
        open_ = true;
        pending_ = full;
        if (known_) {
            if (delta.kind == Kind::Unchanged && delta.bounds.empty())
                pending_ = {};
            if (delta.kind == Kind::Region && !delta.bounds.empty() && full.contains(delta.bounds))
                pending_ = delta.bounds;
        }
        if (!age || age > known_)
            return {};
        Rect area = pending_;
        for (unsigned i = 1; i < age; ++i)
            area = vnframe::cover(area, recent_[i - 1]);
        if (area.empty())
            return Damage::unchanged();
        if (area.area() == full.area())
            return {};
        return Damage::region(area);
    }

    // Failure, abandoned work, window changes and lost pixel ownership all
    // break the chain. Commit the current surface transition, not the union
    // used for repairing an older back buffer.
    void presented(bool success) noexcept {
        if (!success || !open_) {
            invalidate();
            return;
        }
        for (unsigned i = limit - 2; i; --i)
            recent_[i] = recent_[i - 1];
        recent_[0] = pending_;
        if (known_ < limit)
            ++known_;
        open_ = false;
    }
};
} // namespace vnr
