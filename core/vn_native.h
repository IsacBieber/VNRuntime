#pragma once
#include <atomic>

// Opaque backends own the script heap, timers, plug-ins and save codecs.
// The host owns input admission and the ordering of work on the UI thread.
namespace vnr {
enum class Result { pending, success, failure };
class NativeSession {
    std::atomic<bool> suspended_{false};
public:
    // Thread-safe ingress. Do not touch an engine or an audio device here.
    void requestPause(bool pause) { suspended_.store(pause); }
    bool acceptsPointer() const { return !suspended_.load(); }

    template<class Backend> void sync(Backend& b) const {
        if (!b.onOwnerThread()) return;
        bool pause = suspended_.load();
        if (pause == b.paused()) return;
        b.setPaused(pause);
        b.pauseClock(pause);
        b.pauseAudio(pause);
        b.notify(pause);
    }

    // One event-loop turn. Backends may change focus or terminate in any
    // callback. A pending exit must drain even while playback is suspended.
    template<class Backend> Result tick(Backend& b) const {
        sync(b);
        if (b.paused() && !b.stopping()) {
            b.idle();
            return Result::pending;
        }
        b.runScripts();
        b.pollPad();
        if (!b.paused()) b.requestFrame();
        b.dispatch();
        if (!b.stopping()) return Result::pending;
        return b.exitCode() ? Result::failure : Result::success;
    }
};
} // namespace vnr
