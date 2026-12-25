#pragma once
// Shared by the native GL presenter and the offline Canvas host. No STL,
// allocation, platform handles, backend globals, game state or float rounding.
namespace vnframe {
using Area = long long;
struct Rect {
    int x0, y0, x1, y1; // half-open, clipped before area calculation
    bool empty() const { return x1 <= x0 || y1 <= y0; }
    Area area() const { return empty() ? 0 : (Area(x1) - x0) * (Area(y1) - y0); }
    bool contains(Rect b) const {
        return x0 <= b.x0 && y0 <= b.y0 && x1 >= b.x1 && y1 >= b.y1;
    }
};
inline int minCoord(int a, int b) { return a < b ? a : b; }
inline int maxCoord(int a, int b) { return a > b ? a : b; }
inline Rect cover(Rect a, Rect b) {
    if (a.empty()) return b;
    if (b.empty()) return a;
    return {minCoord(a.x0,b.x0),minCoord(a.y0,b.y0),maxCoord(a.x1,b.x1),maxCoord(a.y1,b.y1)};
}
inline Rect intersect(Rect a, Rect b) {
    return {maxCoord(a.x0,b.x0),maxCoord(a.y0,b.y0),minCoord(a.x1,b.x1),minCoord(a.y1,b.y1)};
}

// Bound working storage even if a native producer supplies thousands of strips.
// Every merge preserves coverage. 'fee' estimates the fixed cost per submission
// in pixels. On overflow the running union remains exact as a bounding box.
class Plan {
public:
    static constexpr int capacity = 16;
    Plan(int w, int h, unsigned fee)
        : viewport_{0,0,w,h}, fee_(fee), bounds_{0,0,0,0}, count_(0), spilled_(false) {}
    void add(Rect r) {
        r = intersect(r,viewport_);
        if (r.empty()) return;
        bounds_ = cover(bounds_,r);
        if (spilled_) {
            list_[0] = bounds_;
            return;
        }
        for (int i=0; i<count_;) {
            const Rect current = list_[i];
            if (current.contains(r)) return;
            const Rect joined = cover(current,r);
            if (joined.area() <= current.area() + r.area() + fee_) {
                r = joined;
                list_[i] = list_[--count_];
                i = 0;
            } else {
                ++i;
            }
        }
        if (count_ == capacity) {
            spilled_ = true;
            count_ = 1;
            list_[0] = bounds_;
        } else {
            list_[count_++] = r;
        }
    }
    int count() const { return count_; }
    const Rect& operator[](int index) const { return list_[index]; }
    Rect bounds() const { return bounds_; }
    bool overflow() const { return spilled_; }
    Area pixels() const {
        Area cost = 0;
        for (int i=0;i<count_;i++) {
            const Area a = list_[i].area();
            if (cost > 0x7fffffffffffffffLL - a) return 0x7fffffffffffffffLL;
            cost += a;
        }
        return cost;
    }
    Area cost() const {
        const Area p = pixels(), f = Area(fee_) * count_;
        return p > 0x7fffffffffffffffLL - f ? 0x7fffffffffffffffLL : p + f;
    }
    void finish() {
        if (count_ > 1 && bounds_.area() + fee_ <= cost()) {
            list_[0] = bounds_;
            count_ = 1;
        }
    }
private:
    Rect viewport_;
    unsigned fee_;
    Rect bounds_;
    int count_;
    bool spilled_;
    Rect list_[capacity];
};
} // namespace vnframe
