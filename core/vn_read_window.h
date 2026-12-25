#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>
#include <utility>

namespace vnr {
// Private to one immutable, independently seekable asset. ReadAt accepts an
// absolute offset, destination and exact byte count. A seek needs no special
// notification. No cached span can cross either end of the supplied range.
template<class ReadAt, std::size_t Maximum = 256 * 1024>
class ReadWindow {
    using U = std::uint64_t;
    static constexpr std::size_t initial = 32 * 1024;
    static constexpr std::size_t small = 8 * 1024;
    static_assert(Maximum >= initial && Maximum <= 1024 * 1024, "invalid read window");
    ReadAt source_;
    const U begin_, size_;
    std::unique_ptr<unsigned char[]> bytes_;
    U base_ = 0, next_ = 0;
    std::size_t valid_ = 0, allocated_ = 0, span_ = 0;
    bool primed_ = false;

    bool room(std::size_t n) {
        if (allocated_ >= n) return true;
        // Release first, including at a growth boundary. Never pin both spans.
        bytes_.reset();
        allocated_ = 0;
        bytes_.reset(new (std::nothrow) unsigned char[n]);
        if (!bytes_) return false;
        allocated_ = n;
        return true;
    }

public:
    ReadWindow(ReadAt source, U start, U size)
        : source_(std::move(source)), begin_(start), size_(size) {}
    std::size_t allocated() const noexcept { return allocated_; }

    bool operator()(U pos, void* dst, std::size_t n) {
        if (size_ > std::numeric_limits<U>::max() - begin_ || pos < begin_ ||
            pos - begin_ > size_ || n > size_ - (pos - begin_)) return false;
        if (!n) return true;
        if (!dst) return false;
        auto* target = static_cast<unsigned char*>(dst);
        bool continued = false;
        if (pos >= base_ && pos - base_ < valid_) {
            const auto offset = std::size_t(pos - base_);
            const auto take = std::min(n,valid_ - offset);
            std::memcpy(target, bytes_.get() + offset, take);
            if (take == n) return true;
            target += take;
            pos += take;
            n -= take;
            continued = true;
        }
        const bool tiny = size_ < 1024;
        // Do not allocate for a single read, or a prefix followed by the
        // entire remainder. Tiny images often need many separate fields.
        if (n > small || (tiny && n == size_ - (pos - begin_))) {
            primed_ = false;
            span_ = 0;
            return source_(pos,target,n);
        }
        // A sparse read only primes the window. Grow only after consuming
        // the previous span. Partial overlap uses its cached prefix.
        const bool near = primed_ && pos >= next_ && pos - next_ <= 256;
        if (!continued && !near && !(tiny && primed_)) {
            span_ = 0;
            next_ = pos + n;
            primed_ = source_(pos,target,n);
            return primed_;
        }
        const auto step = span_ ? std::min(Maximum, span_ * 4) : initial;
        // After a second partial request keep a tiny member in full so
        // header probes and rewinds hit the same bounded span.
        const auto start = tiny ? begin_ : pos;
        const auto amount = std::size_t(std::min<U>(step,size_ - (start - begin_)));
        valid_ = 0;
        primed_ = false;
        span_ = 0;
        // A speculative read failure must not turn a valid short read into
        // an error or expose bytes partially written by the failed request.
        if (!room(amount) || !source_(start,bytes_.get(),amount))
            return source_(pos,target,n);
        base_ = start;
        valid_ = amount;
        span_ = step;
        next_ = start + amount;
        primed_ = true;
        std::memcpy(target,bytes_.get()+std::size_t(pos-start),n);
        return true;
    }
};
} // namespace vnr
