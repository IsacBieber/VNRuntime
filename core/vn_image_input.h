#pragma once
#include "vn_read_window.h"
#include "vn_stripes.h"
#include <atomic>
#include <limits>
#include <optional>
#include <type_traits>

namespace vnr {
// One immutable image per stream. For a small prefix followed by decoding,
// fill a bounded, private buffer. Never retain decoded pixels across opens.
// Only supply workers for independent ReadAt (pread or immutable memory).
// Exact reads, sparse input, memory pressure and failed speculation retain
// ReadWindow's normal behavior. Offsets are absolute, including in ReadAt.
template <class ReadAt, unsigned Helpers = 2> class ImageInput {
    using U = std::uint64_t;
    using Buffer = std::unique_ptr<unsigned char[]>;
    static_assert(std::is_nothrow_move_constructible_v<ReadAt>);
    ReadAt source_;
    U start_, size_;
    Stripes<Helpers>* workers_;
    std::optional<ReadWindow<ReadAt>> window_;
    Buffer bytes_;
    bool tried_ = false;

    bool fill(unsigned char* ptr, std::size_t n) {
        if (!workers_ || n < 256u * 1024) {
            try {
                return source_(start_, ptr, n);
            } catch (...) {
                return false;
            }
        }
        std::atomic<bool> ok{true};
        workers_->run(n, [&](std::size_t a, std::size_t b) noexcept {
            try {
                if (source_(start_ + a, ptr + a, b - a))
                    return;
            } catch (...) {
            }
            ok.store(false, std::memory_order_relaxed);
        });
        return ok.load(std::memory_order_relaxed);
    }

  public:
    static constexpr std::size_t limit = 4u * 1024 * 1024;
    ImageInput(ReadAt source, U offset, U size, Stripes<Helpers>* workers = nullptr)
        : source_(std::move(source)), start_(offset), size_(size), workers_(workers) {}

    bool operator()(U pos, void* dst, std::size_t n) {
        if (size_ > std::numeric_limits<U>::max() - start_ || pos < start_ || pos - start_ > size_ ||
            n > size_ - (pos - start_))
            return false;
        if (!n)
            return true;
        if (!dst)
            return false;
        if (!tried_) {
            tried_ = true;
            if (pos == start_ && n <= 8192 && n < size_ && size_ >= 1024 && size_ <= limit) {
                const auto size = static_cast<std::size_t>(size_);
                Buffer p(new (std::nothrow) unsigned char[size]);
                if (p && fill(p.get(), size))
                    bytes_ = std::move(p);
            }
        }
        if (bytes_) {
            std::memcpy(dst, bytes_.get() + static_cast<std::size_t>(pos - start_), n);
            return true;
        }
        if (!window_)
            window_.emplace(std::move(source_), start_, size_);
        return (*window_)(pos, dst, n);
    }

    // Transfer exclusive ownership to a decoder. Failure or another seek
    // simply resumes via the original immutable source, never the modified copy.
    Buffer take(U expectedSize) noexcept {
        if (expectedSize != size_)
            return {};
        return std::move(bytes_);
    }
};
} // namespace vnr
