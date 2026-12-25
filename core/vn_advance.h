#pragma once
#include <cstdint>
#include <cstddef>
#include <cstring>

// Bounded exact cache for a renderer which measures independent glyph advances.
// No font handles, heap allocation, timers or references to the caller's text.
namespace vnr {
struct FontKey {
    int height,angle,weight,emoji,renderer,generation;
    std::uint32_t flags;
    const char16_t* face;
    std::size_t length;
};
class AdvanceTable {
    struct Cell { std::uint32_t cp1; int advance; };
public:
    class Page {
        friend class AdvanceTable;
        static constexpr int Capacity=512;
        Cell slots_[Capacity]{};
        char16_t face_[80]{};
        int height_=0,angle_=0,weight_=0,emoji_=0,renderer_=0,generation_=0;
        std::uint32_t flags_=0;
        std::size_t length_=0;
        bool matches(const FontKey& k) const {
            return k.height==height_ && k.angle==angle_ && k.flags==flags_ &&
                k.weight==weight_ && k.emoji==emoji_ && k.renderer==renderer_ &&
                k.generation==generation_ && length_==k.length &&
                !std::memcmp(k.face,face_,length_*sizeof(char16_t));
        }
        void replace(const FontKey& k) {
            height_=k.height;angle_=k.angle;flags_=k.flags;
            weight_=k.weight;emoji_=k.emoji;renderer_=k.renderer;
            generation_=k.generation;length_=k.length;
            std::memcpy(face_,k.face,length_*sizeof(char16_t));
            std::memset(slots_,0,sizeof(slots_));
        }
    public:
        template<class Measure> int width(std::uint32_t cp,Measure measure) {
            if(cp>0x10ffff || (cp>=0xd800 && cp<=0xdfff))return measure();
            auto& c=slots_[(cp*2654435769u)>>(32-9)];
            if(c.cp1==cp+1)return c.advance;
            int value=measure();
            if(value>0)c={cp+1,value};
            return value;
        }
    };
    Page* select(const FontKey& k) {
        if(!k.face || !k.length || k.length>80)return nullptr;
        if(pages_[last_].matches(k))return &pages_[last_];
        for(unsigned i=0;i<8;++i)
            if(pages_[i].matches(k))return &pages_[last_=i];
        unsigned next=(hand_++)&7u;
        pages_[next].replace(k);
        return &pages_[last_=next];
    }
    void clear() { for(auto& p:pages_)p.length_=0; }
private:
    Page pages_[8];
    unsigned hand_=0,last_=0;
};
}
