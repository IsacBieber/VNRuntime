#pragma once

// Optional last stage of a paced, retained presentation backend. Never skip
// simulation, input, audio, texture updates or the host's pacing contract.
// Each instance belongs to a single window on its owning render thread.
namespace vnr {
struct DisplayState {
    const void* context = nullptr;
    const void* texture = nullptr;
    unsigned image = 0, generation = 0, background = 0;
    int width = 0, height = 0, sourceWidth = 0, sourceHeight = 0;
    float quad[8]{};
    bool valid() const noexcept {
        return context && texture && image && width > 0 && height > 0 &&
               sourceWidth > 0 && sourceHeight > 0;
    }
    bool matches(const DisplayState& b) const noexcept {
        if (context != b.context || texture != b.texture || image != b.image ||
            generation != b.generation || background != b.background ||
            width != b.width || height != b.height || sourceWidth != b.sourceWidth ||
            sourceHeight != b.sourceHeight) return false;
        for (unsigned i = 0; i < 8; ++i)
            if (quad[i] != b.quad[i]) return false;
        return true;
    }
};

struct PresentConditions {
    bool retained = false;    // compositor preserves the last submitted image
    bool paced = false;       // an independent timer or host gate owns pacing
    bool changed = true;      // modified scene, viewport, texture or damage
    bool external = true;     // video, fade, overlay, dialog, post-render callbacks
    bool requested = true;    // user action, readback, expose or lifecycle change
};

class PresentGate {
    DisplayState last_{};
    bool armed_ = false;
    unsigned held_ = 0;
public:
    static constexpr unsigned maxConsecutive = 8;
    void invalidate() noexcept { armed_ = false; held_ = 0; }
    // A true result retains the existing front image. Otherwise this is
    // disarmed until a successful, unoccluded presentation is acknowledged.
    bool retain(const DisplayState& now, PresentConditions c) noexcept {
        if (armed_ && c.retained && c.paced && !c.changed && !c.external &&
            !c.requested && held_ < maxConsecutive && last_.matches(now)) {
            ++held_;
            return true;
        }
        invalidate();
        return false;
    }
    void presented(const DisplayState& now, PresentConditions c, bool succeeded) noexcept {
        invalidate();
        if (succeeded && c.retained && c.paced && !c.external && !c.requested && now.valid()) {
            last_ = now;
            armed_ = true;
        }
    }
};
} // namespace vnr
