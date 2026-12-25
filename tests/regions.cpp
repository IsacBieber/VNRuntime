#include "vn_frame.h"
#include "vn_input.h"
#include <cassert>
#include <cstdio>

int main() {
    // The native API can stream more than the fixed WebAssembly input buffer.
    vnframe::Plan overflow(256,256,0);
    for(int i=0;i<65;i++) overflow.add({i*3,1,i*3+1,2});
    overflow.finish();
    assert(overflow.overflow() && overflow.count()==1 && overflow.pixels()==193);
    assert(vninput::scene.resolve(74,49,74)==vninput::Action::History);
    assert(vninput::scene.resolve(74,50,74)==vninput::Action::Ignore);
    assert(vninput::css.resolve(42,0,42)==vninput::Action::Ignore);
    assert(vninput::css.resolve(0,14.5,14.5)==vninput::Action::Tap);

    for (int w,h,n,fee; std::scanf("%d%d%d%d",&w,&h,&n,&fee)==4;) {
        vnframe::Plan plan(w,h,fee);
        for(int i=0;i<n;i++) {
            vnframe::Rect r{};
            if(std::scanf("%d%d%d%d",&r.x0,&r.y0,&r.x1,&r.y1)!=4) return 2;
            plan.add(r);
        }
        plan.finish();
        std::printf("%d",plan.count());
        for(int i=0;i<plan.count();i++) {
            const auto r=plan[i];
            std::printf(" %d %d %d %d",r.x0,r.y0,r.x1,r.y1);
        }
        std::puts("");
    }
}
