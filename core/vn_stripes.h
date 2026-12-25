#pragma once

#include <array>
#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <thread>
#include <type_traits>

namespace vnr {
// A bounded, synchronous helper for disjoint ranges of *owned* memory.
// Helpers never invoke the VM, allocator, GL, or game callbacks. The calling
// thread takes one range and joins the work before returning to its owner.
// Contention or nested dispatch runs the new job serially. No task queue.
template <unsigned Helpers> class Stripes {
    static_assert(Helpers > 0 && Helpers <= 3, "keep the worker count bounded");
    struct Job {
        void (*call)(void*, std::size_t, std::size_t) noexcept = nullptr;
        void* data = nullptr;
        std::size_t n = 0;
        unsigned count = 0;
        void run(unsigned index) const noexcept {
            const auto chunk = n / count, tail = n % count;
            const auto start = chunk * index + (index < tail ? index : tail);
            call(data, start, start + chunk + (index < tail));
        }
    };
    std::atomic_flag busy_ = ATOMIC_FLAG_INIT;
    std::mutex mutex_;
    std::condition_variable ready_, done_;
    std::array<std::thread, Helpers> threads_{};
    Job active_{};
    std::uint64_t generation_ = 0;
    unsigned workers_ = 0, pending_ = 0;
    bool tried_ = false, stop_ = false;

    void worker(unsigned index) noexcept {
        std::uint64_t seen = 0;
        std::unique_lock<std::mutex> lock(mutex_);
        for (;;) {
            ready_.wait(lock, [&] { return generation_ != seen || stop_; });
            if (stop_)
                return;
            seen = generation_;
            const Job job = active_;
            lock.unlock();
            job.run(index);
            lock.lock();
            if (!--pending_)
                done_.notify_one();
        }
    }
    void start() noexcept {
        tried_ = true;
        try {
            for (; workers_ < Helpers; ++workers_)
                threads_[workers_] = std::thread(&Stripes::worker, this, workers_ + 1);
        } catch (...) {
            // Use available helpers or fall back to the caller alone.
        }
    }

  public:
    Stripes() = default;
    Stripes(const Stripes&) = delete;
    Stripes& operator=(const Stripes&) = delete;

    // Destroy on the owner thread after all callers have returned.
    ~Stripes() {
        if (!workers_)
            return;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            stop_ = true;
        }
        ready_.notify_all();
        for (auto& t : threads_)
            if (t.joinable())
                t.join();
    }

    template <class F> unsigned run(std::size_t n, F&& fn) noexcept {
        using Function = typename std::remove_reference<F>::type;
        static_assert(std::is_nothrow_invocable_v<Function&, std::size_t, std::size_t>,
                      "each range must handle its own errors");
        if (!n)
            return 0;
        if (n <= Helpers || busy_.test_and_set(std::memory_order_acquire)) {
            fn(0, n);
            return 1;
        }
        if (!tried_)
            start();
        if (workers_) {
            const Job job{[](void* arg, std::size_t first, std::size_t end) noexcept {
                              (*static_cast<Function*>(arg))(first, end);
                          },
                          const_cast<void*>(static_cast<const void*>(std::addressof(fn))), n, workers_ + 1};
            {
                std::lock_guard<std::mutex> lock(mutex_);
                active_ = job;
                pending_ = workers_;
                ++generation_;
            }
            ready_.notify_all();
            job.run(0);
            std::unique_lock<std::mutex> lock(mutex_);
            done_.wait(lock, [&] { return !pending_; });
            active_ = {};
        } else {
            fn(0, n);
        }
        const auto count = workers_ + 1;
        busy_.clear(std::memory_order_release);
        return count;
    }
};
} // namespace vnr
