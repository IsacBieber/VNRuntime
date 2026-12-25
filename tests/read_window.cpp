#include "vn_read_window.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <random>
#include <vector>
#include <utility>

using U=std::uint64_t;
static unsigned char value(U v) {return static_cast<unsigned char>(v*17^(v>>7)^(v>>23));}
struct Source {
    U base,length;
    unsigned* calls;
    U* bytes;
    std::size_t limit=~std::size_t{0};
    bool operator()(U off, void* dst, std::size_t count) const {
        assert(count && off>=base && off-base<length && count<=length-(off-base));
        ++*calls;
        *bytes+=count;
        auto* out=static_cast<unsigned char*>(dst);
        if(count>limit){out[0]=0xaa;return false;}
        for(std::size_t i=0;i<count;++i)out[i]=value(off+i);
        return true;
    }
};
int main(){
    constexpr U base=(1ULL<<33)+37, length=1'385'359;
    U bytes=0;
    unsigned n=0;
    Source reader{base,length,&n,&bytes};
    vnr::ReadWindow<Source> window(reader,base,length);
    assert(window(base,nullptr,0));
    assert(window(base+length,nullptr,0));
    assert(!window(base,nullptr,1));
    assert(!window(base-1,nullptr,0));
    assert(!window(base+length+1,nullptr,0));
    std::vector<unsigned char> data(16387,0);
    assert(!window(base+length,data.data(),1));
    assert(!window(base+length-1,data.data(),2));
    assert(!window(base,data.data(),~std::size_t{0}));
    assert(!window(0,data.data(),1));
    assert(!window(~U{0},data.data(),2));
    assert(!n && !window.allocated());
    auto check=[&](auto& w,U off,std::size_t count){
        std::fill(data.begin(),data.end(),0x55);
        assert(w(off,&data[1],count));
        for(std::size_t i=0;i<count;++i)assert(data[i+1]==value(off+i));
        assert(data[0]==0x55 && data[count+1]==0x55);
        assert(w.allocated()<=256*1024);
    };
    U pos=0;
    unsigned logical=0;
    while(pos<length){
        // Misses cross the refill boundary by varying offsets.
        auto count=std::min<U>(length-pos,1+(pos*31+37)%3987);
        check(window,base+pos,count);
        pos+=count;++logical;
    }
    assert(bytes==length && n<=10);
    std::printf("sequential %u logical, %u backing, %llu bytes\n",logical,n,(unsigned long long)bytes);
    std::mt19937 rng(123456);
    for(int i=0;i<20000;++i){
        U off=rng()%(length+1);
        std::size_t count=std::min<U>(length-off,rng()%(data.size()-1));
        check(window,base+off,count);
    }
    bytes=n=0;
    reader.limit=8;
    vnr::ReadWindow<Source> retry(reader,base,length);
    check(retry,base,8);
    check(retry,base+8,8);
    assert(n==3);
    assert(!retry(base+16,data.data(),9));
    check(retry,base+16,8);
    check(retry,base+24,8);
    auto top=std::numeric_limits<U>::max();
    Source high{top-66000,66000,&n,&bytes};
    vnr::ReadWindow<Source> tail(high,high.base,high.length);
    check(tail,top-65,32);
    check(tail,top-33,33);
    assert(tail(top,nullptr,0));
    vnr::ReadWindow<Source> overflow(high,high.base,high.length+1);
    assert(!overflow(high.base,data.data(),1));
    Source tiny{0,128,&n,&bytes};
    vnr::ReadWindow<Source> mini(tiny,0,128);
    check(mini,0,1);check(mini,1,127);
    assert(mini.allocated()==0);
    // Fragmented reads of short members, with offset and end guards.
    for(U length:{1U,2U,3U,7U,127U,128U,1023U,1024U}) {
        n=0;bytes=0;
        Source image{top-length,length,&n,&bytes};
        vnr::ReadWindow<Source> fragment(image,image.base,length);
        for(U i=0;i<length;++i)check(fragment,image.base+i,1);
        assert(n<=2 && bytes<=length+1 && fragment.allocated()<=length);
        if(length>=3 && length<1024) {
            assert(n==2 && bytes==length+1 && fragment.allocated()==length);
            for(U i=0;i<length;++i)check(fragment,image.base+length-1-i,1);
            assert(n==2);
        }
        n=0;bytes=0;
        vnr::ReadWindow<Source> all(image,image.base,length);
        check(all,image.base,std::size_t(length));
        assert(n==1 && bytes==length && !all.allocated());
    }
    n=0;bytes=0;
    Source brief{base,101,&n,&bytes};
    vnr::ReadWindow<Source> rewind(brief,base,brief.length);
    check(rewind,base+48,4);
    check(rewind,base+9,13);
    check(rewind,base,101);
    assert(n==2 && bytes==105 && rewind.allocated()==101);
    n=0;bytes=0; brief.limit=6;
    vnr::ReadWindow<Source> fallback(brief,base,brief.length);
    check(fallback,base,6);
    check(fallback,base+6,6);
    assert(n==3 && bytes==113);
    check(fallback,base+95,6);
    assert(!fallback(base+96,data.data(),6));
    assert(n==4 && bytes==119);
    Source fail{base,length,&n,&bytes,0};
    vnr::ReadWindow<Source> missing(fail,base,length);
    assert(!missing(base,data.data(),1));
    assert(!missing(base+1,data.data(),1));
    std::puts("PASS 20000 random reads, tails, overflow, retry, short members and failures");
}
