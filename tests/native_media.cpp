#include "vn_advance.h"
#include "vn_pcm.h"
#include "vn_alpha.h"
#include <atomic>
#include <cassert>
#include <cstring>
#include <cstdio>
#include <thread>
#include <vector>

static void check_metrics(){
    vnr::AdvanceTable cache;
    const char16_t face[]=u"A吉";
    vnr::FontKey k{24,0,400,0,1,37,0,face,2};
    int calls=0;
    auto read=[&]{return 100+(++calls);};
    auto* page=cache.select(k);
    assert(page && page->width(0x41,read)==101);
    assert(cache.select(k)->width(0x41,read)==101 && calls==1);
    auto other=k;
    for(int i=0;i<8;++i){
        other=k;
        switch(i){
        case 0:++other.height;break;
        case 1:++other.angle;break;
        case 2:++other.weight;break;
        case 3:++other.emoji;break;
        case 4:++other.renderer;break;
        case 5:++other.generation;break;
        case 6:++other.flags;break;
        case 7:other.face=u"A冬";break;
        }
        assert(cache.select(other)->width(0x41,read)==102+i);
    }
    assert(cache.select(k)->width(0x41,read)==110);
    cache.clear();
    assert(cache.select(k)->width(0x41,read)==111);
    other.face=nullptr;assert(cache.select(other)==nullptr);
    other=k;other.length=81;assert(!cache.select(other));
    other.length=0;assert(!cache.select(other));
    for(unsigned cp:{0xd800u,0xdfffu,0x110000u}){
        int before=calls;
        cache.select(k)->width(cp,read);cache.select(k)->width(cp,read);
        assert(before+2==calls);
    }
    for(unsigned cp=0;cp<0x120000;cp+=3){
        auto f=[&]{return 2+int(cp%113);};
        assert(cache.select(k)->width(cp,f)==f());
    }
    assert(cache.select(k)->width(0x5b57,[]{return 0;})==0);
    assert(cache.select(k)->width(0x5b57,[]{return 16;})==16);
}
using Bank=vnr::PcmBank<unsigned>;
static auto item(unsigned i) {
    auto x=std::make_unique<Bank::Clip>();
    x->format=44100;x->frames=5;x->stride=2;
    x->input={0,255,static_cast<unsigned char>(i)};
    x->pcm={0,0,1,0,2,0,3,0,4,static_cast<unsigned char>(i)};
    return x;
}
static void check_audio(){
    Bank b;
    assert(!b.publish(nullptr));
    assert(!b.publish(std::make_unique<Bank::Clip>()));
    auto half=item(1);half->pcm.pop_back();assert(!b.publish(std::move(half)));
    auto longClip=item(2);longClip->input.resize(Bank::inputLimit+1);
    assert(!b.publish(std::move(longClip)));
    assert(b.publish(item(1)) && !b.publish(item(1)));
    assert(!b.find({0,255,2}) && !b.find({0,255}) && !b.find({}));
    Bank::Player a{b.find({0,255,1})},second{a.clip};
    unsigned done=17;unsigned char bytes[16];
    std::memset(bytes,0xA5,sizeof(bytes));
    assert(a.play(nullptr,0,done) && done==0 && a.at==0);
    assert(a.play(bytes,2,done) && done==2 && bytes[2]==1 && bytes[4]==0xA5);
    assert(second.at==0 && a.at==2);
    assert(!a.play(bytes,10,done) && done==3 && bytes[0]==2 && bytes[5]==1 && bytes[6]==0xA5);
    assert(!a.play(bytes,1,done) && done==0);
    assert(a.seek(1) && !a.seek(UINT64_MAX) && a.at==1);
    assert(a.play(bytes,4,done) && done==4);
    assert(a.seek(5) && !a.play(bytes,1,done) && done==0);
    for(int i=2;i<=12;++i)assert(b.publish(item(i)));
    assert(!b.find({0,255,1}));
    assert(second.play(bytes,5,done) && bytes[9]==1);
    std::vector<std::thread> workers;
    for(unsigned j=0;j<6;++j)workers.emplace_back([&,j]{
        for(unsigned i=0;i<2000;++i){
            auto c=static_cast<unsigned char>((i+3*j)&31);
            b.publish(item(c));
            auto p=b.find({0,255,c});
            if(p)assert(p->ready() && p->pcm.back()==c);
        }
    });
    for(auto& w:workers)w.join();
}
int main(){
    check_metrics();check_audio();
    for(int d=0;d<256;++d)for(int s=0;s<256;++s)for(int a=0;a<256;++a){
        int diff=(s-d)*a;
        int ref=d+(diff<0?(diff-255)/256:diff/256);
        assert(int(vnr::overByte(d,s,a))==ref);
    }
    std::puts("OK advance keys, codepoints, bounded audio replay, independent cursors, eviction, seek, six threads, 16777216 alpha inputs");
}
