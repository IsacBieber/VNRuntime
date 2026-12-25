// A common off-screen presenter drives the same TJS2 program and native HDA
// calls. The only variables are the interpreter backend and row function.
// No media, precomputed rules, KAG plug-ins, graphics drivers or waits.
#include "krkr_hda.inc"
#include "vn_pixels.h"
#include <cstring>
#include "tjs_eval.h"
#include "tjsObject.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <stdexcept>
#include <vector>

namespace {
using namespace TJS;
using Clock = std::chrono::steady_clock;
constexpr int width = 1280, height = 720;
constexpr auto script = uR"VNR(
class Card {
    var x=0,y=0,w=133,h=51,idx=0,lit=0,page=0,border=3;
    function Card(i,p) { idx=i; page=p; x=28+(i%8)*154; y=66+(i\8)*94; }
    function toggle(){ lit=!lit; }
    function paint() { nativeStroke(x,y,w,h,idx+page); }
    function active() { nativeStroke(x+border,y+border,w-6,h-6,idx+27); }
    function move(dx,dy) { x+=dx; y+=dy; }
    function value() { return idx*31+page; }
    function number() { return idx; }
    function copyPos() { return [x,y]; }
    function reset() { lit=0; }
}
var marks=%[], names=[];
for(var j=0;j<384;j++) {
    var key="row_"+j;
    names.add(key);
    marks[key]=j*5+3;
}
function compose(t) {
    var total=t+1, phase=t%4, page=t%11, i;
    if(phase==0 || phase==1) {
        var buttons=[], click=[];
        for(i=0;i<48;i++) {
            var card=new Card(i,page);
            buttons.add(card);
            click.add(card.value);
        }
        for(i=0;i<buttons.count;i++) {
            var b=buttons[i];
            if(i%8==page%8) { b.toggle(); b.move(2,1); }
            b.paint();
            if(b.lit)b.active();
            total=(total*7+click[i]()+marks[names[(i*61+t)%384]])%1000003;
        }
    } else if(phase==2) {
        var labels=%[];
        (Dictionary.assign incontextof labels)(marks);
        for(i=0;i<18;i++) {
            var name=names[(i*67+t)%384], pos=labels[name];
            nativeStroke(64,25+37*i,580+pos%484,29,pos);
            total=(total*7+pos)%1000003;
            delete labels[name];
        }
    } else {
        nativeStroke(0,0,1280,720,page);
        nativeStroke(38,536,1204,160,total);
        total+=marks[names[(t*37)%384]];
    }
    return total;
}
)VNR";

struct Presenter final : tTJSDispatch {
    std::vector<tjs_uint32> image, source, base;
    unsigned calls = 0, pixels = 0;
#ifndef VN_COMPARE_UPSTREAM
    const vnr::Pixels& dispatch = vnr::nativePixels(std::strcmp(VN_SCENE_ISA, "avx2") == 0);
    const vnr::BlendSpan blend = dispatch.keepAlpha;
#endif
    Presenter() : image(width * height), source(image.size()), base(image.size()) {
#ifndef VN_COMPARE_UPSTREAM
        if (std::strcmp(dispatch.isa, VN_SCENE_ISA) != 0)
            throw std::runtime_error("expected CPU dispatch unavailable");
#endif
        std::mt19937 numbers(51023);
        for (auto& v : source)
            v = numbers();
        for (auto& v : base)
            v = numbers();
    }
    tjs_error TJS_INTF_METHOD FuncCall(tjs_uint32, const tjs_char*, tjs_uint32*, tTJSVariant* result,
                                       tjs_int argc, tTJSVariant** args, iTJSDispatch2*) override {
        if (argc != 5)
            return TJS_E_INVALIDPARAM;
        const int x = int(args[0]->AsInteger()), y = int(args[1]->AsInteger());
        const int w = int(args[2]->AsInteger()), h = int(args[3]->AsInteger());
        const int k = int(args[4]->AsInteger());
        if (x < 0 || y < 0 || w <= 0 || h <= 0 || width - w < x || height - h < y || k < 0)
            return TJS_E_INVALIDPARAM;
        const int u = k % (width - w + 1), v = (k / 7) % (height - h + 1);
        ++calls;
        pixels += unsigned(w * h);
        for (int i = 0; i < h; i++) {
            auto* row = image.data() + (i + y) * width + x;
            const auto* src = source.data() + (i + v) * width + u;
#ifdef VN_COMPARE_UPSTREAM
            KRKR_HDA(row, src, w);
#else
            blend(row, row, src, w);
#endif
        }
        if (result)
            *result = 1;
        return TJS_S_OK;
    }
};

void run(int passes) {
    Presenter sink;
    vntjs::VM vm;
    auto* global = vm.ptr->GetGlobalNoAddRef();
    tTJSVariant callback(&sink, nullptr);
    if (TJS_FAILED(global->PropSet(TJS_MEMBERENSURE | TJS_IGNOREPROP, u"nativeStroke", nullptr, &callback,
                                   global)))
        throw std::runtime_error("registration");
    vm.ptr->ExecScript(script);
    tjs_uint32 hint = 0;
    for (int p = -1; p < passes; p++) {
        unsigned value = 1;
        sink.calls = sink.pixels = 0;
        auto start = Clock::now();
        for (int step = 0; step < 64; step++) {
            std::copy(sink.base.begin(), sink.base.end(), sink.image.begin());
            tTJSVariant command(step), result;
            tTJSVariant* args[] = {&command};
            if (TJS_FAILED(global->FuncCall(0, u"compose", &hint, &result, 1, args, global)) ||
                result.Type() != tvtInteger)
                throw std::runtime_error("scene callback");
            value = (value * 31 + unsigned(result.AsInteger())) ^ sink.image[step * 4153];
            if (!passes) {
                unsigned long long hash = 0;
                for (auto word : sink.image)
                    hash = hash * 1099511628211ULL ^ word;
                std::printf("%d %u %u %u %llu\n", step, value, sink.calls, sink.pixels, hash);
            }
        }
        auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count();
        if (p >= 0)
            std::printf("scene64 64 %u %lld\n", value ^ sink.calls ^ sink.pixels, (long long)ns);
    }
}
} // namespace
int main(int argc, char** argv) {
    try {
        int passes = argc > 1 ? std::atoi(argv[1]) : 3;
        if (passes < 0 || passes > 200)
            return 2;
        run(passes);
        return 0;
    } catch (const TJS::eTJS& e) {
        for (auto* p = e.GetMessage().c_str(); *p; p++)
            std::fputc(*p < 128 ? *p : '?', stderr);
        std::fputc('\n', stderr);
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s\n", e.what());
    }
    return 1;
}
