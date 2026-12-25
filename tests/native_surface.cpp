#include "vn_native.h"
#include "vn_surface.h"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <random>
#include <string>
#include <thread>

using namespace vnr;
struct Host {
    bool owner=true,paused_=false,exit_=false,fail=false,sleepDuringStep=false,quitDuringDispatch=false;
    std::string log;
    bool onOwnerThread() const { return owner; }
    bool paused() const { return paused_; }
    bool stopping() const { return exit_; }
    void setPaused(bool p) { paused_=p; log+=p?"P":"R"; }
    void pauseClock(bool) { log+="c"; }
    void pauseAudio(bool) { log+="a"; }
    void notify(bool) { log+="n"; }
    void runScripts() { log+="s"; if(sleepDuringStep) paused_=true; }
    void pollPad() { log+="p"; }
    void requestFrame() { log+="f"; }
    void dispatch() { log+="d"; if(quitDuringDispatch) exit_=true; }
    void idle() { log+="i"; }
    int exitCode() const { return fail ? 1 : 0; }
};
static void lifecycle() {
    NativeSession a,b;
    Host h;
    assert(a.tick(h)==Result::pending && h.log=="spfd");
    h.log.clear(); h.owner=false;
    std::thread t([&]{a.requestPause(true);a.sync(h);});
    t.join();
    assert(!a.acceptsPointer() && b.acceptsPointer() && h.log.empty());
    h.owner=true;
    a.sync(h); a.sync(h);
    assert(a.tick(h)==Result::pending && h.log=="Pcani");
    h.log.clear(); a.requestPause(false); a.sync(h);
    assert(a.tick(h)==Result::pending && h.log=="Rcanspfd");
    h.log.clear(); h.sleepDuringStep=true;
    assert(a.tick(h)==Result::pending && h.log=="spd");
    h.log.clear(); h.exit_=true; a.requestPause(true);
    assert(a.tick(h)==Result::success && h.log=="spd");
    h.fail=true;
    assert(a.tick(h)==Result::failure);
    Host other; other.quitDuringDispatch=true;
    assert(b.tick(other)==Result::success && other.log=="spfd");
}
static auto copyRows=[](Rows rows,bool direct) {
    if(direct) {
        for(int n=0;n<4;++n) rows.slice(rows.height*n/4,rows.height*(n+1)/4).copy();
        return;
    }
    for(int y=0;y<rows.height;++y) for(int x=0;x<rows.width;++x) {
        auto in=rows.src+y*rows.pitch+x*4;
        auto dst=rows.dst+y*rows.stride+x*4;
        dst[0]=in[2]; dst[1]=in[1]; dst[2]=in[0]; dst[3]=in[3];
    }
};
int main() {
    lifecycle();
    Surface s;
    assert(!s.resize(0,33) && !s.resize(-1,5));
    std::mt19937 rng(0x1fc0);
    auto number=[&](int n){return int(rng()%n);};
    long long updates=0,batches=0,aborted=0,bytes=0,submits=0;
    for (auto size:{std::pair<int,int>{2,1},{15,19},{16,32},{33,65},{103,83},{177,69},{1920,1080}}) {
        int w=size.first,h=size.second;
        assert(s.resize(w,h));
        std::vector<Byte> actual(w*h*4,13),gold=actual;
        auto send=[&](Rect r,const Byte* p,int pitch){
            assert(r.x0>=0 && r.y0>=0 && r.x1<=w && r.y1<=h && !r.empty());
            for(int y=r.y0;y<r.y1;++y)
                std::memcpy(&actual[(y*w+r.x0)*4],p+(y-r.y0)*pitch,(r.x1-r.x0)*4);
            submits++;
        };
        assert(s.push({-1,0,1,1},actual.data(),4,true,copyRows)==0);
        assert(s.push({0,0,1,1},nullptr,4,true,copyRows)==0);
        for(int frame=0;frame<(w>200 ? 15:480);++frame) {
            std::vector<Byte> expected=gold;
            int count=frame%99==43 && w<200 ? 145 : number(7)+1;
            if(w>200) count=1;
            for(int j=0;j<count;++j) {
                const bool all=j==0 && (frame%9==0 || w>200);
                int x=all?0:number(w),y=all?0:number(h);
                int a=all?w:1+number(w-x),b=all?h:1+number(h-y);
                int pitch=4*a+4*number(4);
                bool reverse=number(2),direct=number(5)!=0;
                std::vector<Byte> buffer(pitch*b);
                Byte* ptr=buffer.data()+(reverse?(b-1)*pitch:0);
                if(reverse) pitch=-pitch;
                for(int k=0;k<b;++k) std::memcpy(ptr+k*pitch,&expected[(w*(y+k)+x)*4],4*a);
                int mode=number(5);
                for(int k=0;k<mode;++k) ptr[number(b)*pitch+number(4*a)]^=1+number(255);
                if(mode==4) std::fill(buffer.begin(),buffer.end(),number(256));
                for(int k=0;k<b;++k) for(int l=0;l<a;++l) {
                    auto d=&expected[4*((y+k)*w+x+l)];
                    std::memcpy(d,ptr+k*pitch+l*4,4);
                    if(!direct) std::swap(d[0],d[2]);
                }
                s.push({x,y,x+a,y+b},ptr,pitch,direct,copyRows);
                ++updates;
            }
            if(frame%13==4) { s.discard(); ++aborted; continue; }
            Stats stats=s.commit(send);
            assert(stats.received && !s.pending().received);
            if(stats.calls==0) assert(!stats.copied);
            gold.swap(expected);
            assert(actual==gold);
            bytes+=actual.size(); ++batches;
            if(frame%23==10) s.invalidate();
        }
    }
    std::printf("{\"lifecycle\":true,\"updates\":%lld,\"commits\":%lld,\"discarded\":%lld,\"comparedBytes\":%lld,\"uploads\":%lld}\n",updates,batches,aborted,bytes,submits);
}
