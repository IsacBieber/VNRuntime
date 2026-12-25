#pragma once
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

// Short immutable UI sounds only. Each decoder owns its cursor. The shared
// bank publishes a clip only after all its samples have actually been heard
// by the decoder, never because an expected duration was reached by a timer.
namespace vnr {
template<class Format>
class PcmBank {
public:
    using Bytes=std::vector<std::uint8_t>;
    static constexpr std::size_t inputLimit=128*1024;
    static constexpr std::size_t outputLimit=384*1024;
    struct Clip {
        Format format{};
        Bytes input,pcm;
        std::uint32_t frames=0,stride=0;
        bool ready() const noexcept {
            return !input.empty() && input.size()<=inputLimit &&
                frames && stride && std::uint64_t(frames)*stride==pcm.size() &&
                pcm.size()<=outputLimit;
        }
    };
    using Handle=std::shared_ptr<const Clip>;
    struct Player {
        Handle clip;
        std::uint32_t at=0;
        bool play(void* dst,std::uint32_t n,std::uint32_t& rendered) noexcept {
            const std::uint32_t left=clip->frames-at;
            rendered=n<left?n:left;
            if(rendered)std::memcpy(dst,clip->pcm.data()+std::size_t(at)*clip->stride,
                                     std::size_t(rendered)*clip->stride);
            at+=rendered;
            return rendered==n;
        }
        bool seek(std::uint64_t frame) noexcept {
            if(frame>clip->frames)return false;
            at=static_cast<std::uint32_t>(frame);
            return true;
        }
    };
    Handle find(const Bytes& input) {
        if(input.empty() || input.size()>inputLimit)return {};
        std::lock_guard<std::mutex> lock(mu_);
        for(auto& e:items_) if(e && e->input==input)return e;
        return {};
    }
    bool publish(std::unique_ptr<Clip> finished) {
        if(!finished || !finished->ready())return false;
        Handle clip(std::move(finished)),old;
        {
            std::lock_guard<std::mutex> lock(mu_);
            for(auto& e:items_)if(e && e->input==clip->input)return false;
            old.swap(items_[hand_]);
            items_[hand_]=std::move(clip);
            hand_=(hand_+1)%items_.size();
        }
        return true;
    }
private:
    std::array<Handle,8> items_{};
    std::size_t hand_=0;
    std::mutex mu_;
};
}
