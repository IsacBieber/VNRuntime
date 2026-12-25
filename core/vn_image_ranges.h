#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <utility>

namespace vnr {
// A byte budget for *immutable* image streams only. Each mount owns its own
// instance. Within a mount a nonzero ID must name the same bytes and length
// for the entire lifetime of every reader, even after trim(). Never use this
// in front of access control, mutable storage or a cursor-based API.
//
// A successful ReadAt must completely fill the requested destination. The
// destination belongs to the caller. Neither it nor the reader is retained.
// Concurrent misses may issue independent reads. No callback runs under lock.
template <std::size_t Slots = 192> class ImageRanges {
    static_assert(Slots > 0);
    using U = std::uint64_t;
    struct Free {
        void operator()(unsigned char* p) const noexcept { std::free(p); }
    };
    using Data = std::unique_ptr<unsigned char, Free>;
    struct Item {
        U id = 0, offset = 0;
        std::size_t length = 0;
        Data data;
    };

    std::array<Item, Slots> items_{};
    mutable std::mutex mutex_;
    std::size_t budget_, used_ = 0, count_ = 0;
    U epoch_ = 0;

    // First entry is most recent. Only move small descriptors, never pixels.
    std::size_t find(U id, U offset, std::size_t length) const noexcept {
        for (std::size_t i = 0; i < count_; ++i) {
            const auto& item = items_[i];
            if (item.id == id && item.offset == offset && item.length == length)
                return i;
        }
        return count_;
    }
    void touch(std::size_t i) noexcept {
        if (!i)
            return;
        auto item = std::move(items_[i]);
        for (; i; --i)
            items_[i] = std::move(items_[i - 1]);
        items_[0] = std::move(item);
    }
    void removeLast() noexcept {
        auto& last = items_[--count_];
        used_ -= last.length;
        last = {};
    }

  public:
    static constexpr std::size_t minimum = 1024;
    static constexpr std::size_t maximum = 4u * 1024 * 1024;
    explicit ImageRanges(std::size_t bytes) noexcept : budget_(bytes) {}
    struct Usage {
        std::size_t bytes, budget, count;
    };
    Usage usage() const {
        std::lock_guard<std::mutex> lock(mutex_);
        return {used_, budget_, count_};
    }

    // Use trim(0) to release all retained buffers and disable admission.
    // Reads already outside the lock may complete, but cannot refill the cache.
    void trim(std::size_t bytes = 0) {
        std::lock_guard<std::mutex> lock(mutex_);
        ++epoch_;
        budget_ = bytes;
        while (used_ > budget_)
            removeLast();
    }

    template <class ReadAt>
    bool read(U id, U offset, void* dst, std::size_t length, ReadAt&& source, bool* hit = nullptr) {
        if (hit)
            *hit = false;
        if ((length && !dst) || length > std::numeric_limits<U>::max() - offset)
            return false;
        if (!id || length < minimum || length > maximum)
            return source(offset, dst, length);
        U epoch;
        bool cacheable;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            epoch = epoch_;
            cacheable = length <= budget_;
            if (cacheable) {
                const auto index = find(id, offset, length);
                if (index != count_) {
                    std::memcpy(dst, items_[index].data.get(), length);
                    touch(index);
                    if (hit)
                        *hit = true;
                    return true;
                }
            }
        }
        if (!source(offset, dst, length))
            return false;
        if (!cacheable)
            return true;
        std::lock_guard<std::mutex> lock(mutex_);
        if (epoch_ != epoch || length > budget_ || find(id, offset, length) != count_)
            return true;
        // Evict before allocating so even the temporary payload fits the cap.
        while (count_ == Slots || used_ > budget_ - length)
            removeLast();
        Data bytes(static_cast<unsigned char*>(std::malloc(length)));
        if (bytes) {
            std::memcpy(bytes.get(), dst, length);
            items_[count_] = {id, offset, length, std::move(bytes)};
            used_ += length;
            touch(count_++);
        }
        return true;
    }
};
} // namespace vnr
