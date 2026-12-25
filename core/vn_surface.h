#pragma once
#include "vn_frame.h"
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <vector>

namespace vnr {
using vnframe::Area;
using vnframe::Rect;
using Byte = unsigned char;

// Descriptors borrow source memory for push() only. Jobs may be distributed to
// an existing synchronous pool. The sink always sees positive pitch, top down.
struct Rows {
    const Byte* src;
    Byte* dst;
    int width, height, pitch, stride;
    Rows slice(int from, int until) const {
        return {src + std::ptrdiff_t(from) * pitch,
                dst + std::ptrdiff_t(from) * stride,
                width,
                until - from,
                pitch,
                stride};
    }
    Rows window(Rect r) const {
        auto part = slice(r.y0, r.y1);
        part.src += r.x0 * 4;
        part.dst += r.x0 * 4;
        part.width = r.x1 - r.x0;
        return part;
    }
    void copy() const {
        if (pitch == stride && stride == width * 4) {
            std::memcpy(dst, src, std::size_t(stride) * height);
            return;
        }
        for (int i = 0; i < height; ++i)
            std::memcpy(dst + std::ptrdiff_t(i) * stride, src + std::ptrdiff_t(i) * pitch,
                        std::size_t(width) * 4);
    }
    bool equal(int row, int left, int right) const {
        return !std::memcmp(src + std::ptrdiff_t(row) * pitch + left * 4,
                            dst + std::ptrdiff_t(row) * stride + left * 4, std::size_t(right - left) * 4);
    }
};
struct Stats {
    Rect input{};
    Area received = 0, copied = 0, submitted = 0;
    int writes = 0, calls = 0;
};

class Surface {
    Rect view_{}, dirty_{};
    bool valid_ = false, complete_ = false;
    std::vector<Byte> bytes_;
    std::vector<Rect> parts_;
    Stats stats_{};

    int stride() const { return view_.x1 * 4; }
    Byte* ptr(int x, int y) { return bytes_.data() + std::size_t(y) * stride() + x * 4; }
    void reset() {
        dirty_ = {};
        complete_ = false;
        stats_ = {};
        parts_.clear();
    }
    void mark(Rect r) {
        dirty_ = cover(dirty_, r);
        parts_.push_back(r);
        if (r.contains(view_))
            complete_ = true;
        stats_.copied += r.area();
        ++stats_.writes;
    }
    // Drop only byte-identical margins, including alpha. Monotone expansion
    // keeps the worst case linear. No hashing and no padding comparisons.
    static Rect vertical(const Rows& rows) {
        int y = 0, end = rows.height, w = rows.width;
        while (y < end && rows.equal(y, 0, w))
            ++y;
        if (y == end)
            return {};
        while (end > y + 1 && rows.equal(end - 1, 0, w))
            --end;
        return {0, y, w, end};
    }
    static Rect horizontal(const Rows& rows, Rect band) {
        const int y = band.y0, end = band.y1;
        int left = band.x0, right = band.x1;
        while (left + 16 <= band.x1 && rows.equal(y, left, left + 16))
            left += 16;
        while (right - 16 >= left && rows.equal(y, right - 16, right))
            right -= 16;
        for (int j = y + 1; j < end && (left > band.x0 || right < band.x1); ++j) {
            if (left > band.x0 && !rows.equal(j, band.x0, left)) {
                int p = band.x0;
                while (p < left && rows.equal(j, p, p + 16))
                    p += 16;
                left = p;
            }
            if (right < band.x1 && !rows.equal(j, right, band.x1)) {
                int p = band.x1;
                while (p > right && rows.equal(j, p - 16, p))
                    p -= 16;
                right = p;
            }
        }
        return {left, y, right, end};
    }
    // A gap test selects an axis, never which pixels to discard. Only
    // vertical() and horizontal() may remove identical pixels. Recursion and plan size are
    // bounded even for a checkerboard. Dense frames stop after a few probes.
    static void divide(const Rows& rows, Rect hit, vnframe::Plan& plan, unsigned depth) {
        constexpr Area threshold = 8192;
        const int h = hit.y1 - hit.y0;
        if (!depth || hit.area() < threshold || plan.overflow()) {
            plan.add(horizontal(rows, hit));
            return;
        }
        Rect a = hit, b = hit;
        bool cut = false;
        if (h >= 48) {
            const int mid = hit.y0 + h / 2;
            for (int y : {mid, mid - h / 4, mid + h / 4}) {
                if (rows.equal(y, hit.x0, hit.x1)) {
                    a.y1 = b.y0 = y;
                    cut = true;
                    break;
                }
            }
        }
        if (!cut) {
            hit = horizontal(rows, hit);
            a = b = hit;
            const int width = hit.x1 - hit.x0;
            if (width < 128 || hit.area() < threshold) {
                plan.add(hit);
                return;
            }
            const int mid = hit.x0 + width / 2;
            for (int x : {mid, mid - width / 4, mid + width / 4}) {
                if (rows.equal(hit.y0, x - 16, x + 16) && rows.equal(hit.y1 - 1, x - 16, x + 16)) {
                    a.x1 = b.x0 = x;
                    cut = true;
                    break;
                }
            }
        }
        if (!cut) {
            plan.add(hit);
            return;
        }
        for (Rect part : {a, b}) {
            const Rect local = vertical(rows.window(part));
            if (!local.empty()) {
                Rect r{part.x0 + local.x0, part.y0 + local.y0, part.x0 + local.x1, part.y0 + local.y1};
                divide(rows, r, plan, depth - 1);
            }
        }
    }
    template <class Sink> void send(Rect r, Sink& sink) {
        sink(r, static_cast<const Byte*>(ptr(r.x0, r.y0)), stride());
        stats_.submitted += r.area();
        ++stats_.calls;
    }
    template <class Sink> void emit(Sink& sink) {
        if (parts_.empty())
            return;
        if (complete_ || parts_.size() == 1) {
            send(dirty_, sink);
            return;
        }
        // After cancelled batches or a resize, never upload unproven gaps.
        if (valid_) {
            if (dirty_.area() <= stats_.copied + 2048) {
                send(dirty_, sink);
                return;
            }
            if (parts_.size() <= 128) {
                vnframe::Plan plan(view_.x1, view_.y1, 2048);
                for (Rect r : parts_) {
                    plan.add(r);
                    if (plan.overflow())
                        break;
                }
                if (!plan.overflow()) {
                    plan.finish();
                    if (plan.cost() <= stats_.copied + 2048 * Area(parts_.size())) {
                        for (int i = 0; i < plan.count(); ++i)
                            send(plan[i], sink);
                        return;
                    }
                }
            }
            if (stats_.copied * 2 >= dirty_.area()) {
                send(dirty_, sink);
                return;
            }
        }
        for (Rect r : parts_)
            send(r, sink);
    }

  public:
    bool resize(int w, int h) {
        valid_ = false;
        reset();
        view_ = {};
        bytes_.clear();
        if (w <= 0 || h <= 0 || w > std::numeric_limits<int>::max() / 4 ||
            std::size_t(h) > bytes_.max_size() / (std::size_t(w) * 4))
            return false;
        bytes_.assign(std::size_t(w) * 4 * h, 0);
        view_ = {0, 0, w, h};
        return true;
    }
    void discard() {
        if (!parts_.empty())
            valid_ = false;
        reset();
    }
    void invalidate() {
        valid_ = false;
        reset();
    }
    const Stats& pending() const { return stats_; }
    bool synchronized() const { return valid_ && parts_.empty(); }

    // Queue accepted, clipped rectangles in producer order. Last writer wins.
    // CopyPolicy implements packed copies and optional red/blue conversion.
    template <class CopyPolicy>
    Area push(Rect r, const Byte* src, int pitch, bool sameFormat, CopyPolicy copy) {
        if (!src || r.empty() || !view_.contains(r))
            return 0;
        const Area span = pitch < 0 ? -Area(pitch) : Area(pitch);
        const Area line = Area(r.x1 - r.x0) * 4;
        if (r.y1 - r.y0 > 1 &&
            (span < line || span * (r.y1 - r.y0 - 1) + line > std::numeric_limits<std::ptrdiff_t>::max()))
            return 0;
        stats_.input = cover(stats_.input, r);
        stats_.received += r.area();
        Rows rows{src, ptr(r.x0, r.y0), r.x1 - r.x0, r.y1 - r.y0, pitch, stride()};
        if (valid_ && sameFormat && rows.width >= 16 && r.area() >= 512) {
            Rect hit = vertical(rows);
            if (hit.empty())
                return 0;
            auto write = [&](Rect part) {
                copy(rows.window(part), true);
                mark({r.x0 + part.x0, r.y0 + part.y0, r.x0 + part.x1, r.y0 + part.y1});
            };
            if (hit.area() >= 8192) {
                vnframe::Plan plan(rows.width, rows.height, 2048);
                divide(rows, hit, plan, 5);
                plan.finish();
                if (!plan.overflow() && plan.count() > 1 && plan.cost() < plan.bounds().area() + 2048) {
                    for (int i = 0; i < plan.count(); ++i)
                        write(plan[i]);
                    return plan.pixels();
                }
                hit = plan.bounds();
            } else {
                hit = horizontal(rows, hit);
            }
            write(hit);
            return hit.area();
        }
        copy(rows, sameFormat);
        mark(r);
        return r.area();
    }
    template <class Sink> Stats commit(Sink sink) {
        emit(sink);
        if (complete_)
            valid_ = true;
        const Stats result = stats_;
        reset();
        return result;
    }
};
} // namespace vnr
