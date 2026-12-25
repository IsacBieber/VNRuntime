// The same executable source is linked against each TJS2 library. No rule
// table, precomputed answer, media, engine-specific KAG tags or file access.
#include "../native/tjs_eval.h"
#include "tjsObject.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>

namespace {
using namespace TJS;
constexpr auto program = uR"VNR(
class Button {
    var x=0, y=0, width=130, height=40, value=0, enabled=1, z=4;
    function Button(i) { x=i%6*160; y=i%17*51; value=i; }
    function hit(a,b) { return enabled && a>=x && b>=y && a<x+width && b<y+height; }
    function action(i) { return value+i+z; }
    function move(dx,dy) { x+=dx; y+=dy; }
    function show() { enabled=1; }
    function hide() { enabled=0; }
    function toggle() { enabled=!enabled; }
    function reset() { enabled=1; value=0; }
}
class Toggle extends Button {
    function Toggle(i) { super.Button(i); }
    function action(i) { return value-i; }
}
function loopMath(n) {
    var s=1;
    for(var i=0;i<n;i++) s=(s*17+i)%1000003;
    return s;
}
function cardObjects(n) {
    var s=0;
    for(var i=0;i<n;i++) {
        var b=new Button(i);
        b.move(1,2);
        s+=b.action(3)+b.hit(b.x,b.y);
    }
    return s;
}
function arrays(n) {
    var s=0;
    for(var i=0;i<n;i++) {
        var a=[i,i+1,i%7];
        a.add(a[0]+a[1]);
        s+=a.pop()+a.count;
    }
    return s;
}
function slots(n) {
    var s=0;
    for(var i=0;i<n;i++) {
        var d=%[page:i%10, index:i, text:"history", visible:1, x:i+10, y:i+17];
        d.index+=2;
        s+=d.index+d.y+d.text.length;
    }
    return s;
}
function lookup(n) {
    var keys=[], d=%[], i, s=0;
    for(i=0;i<1024;i++) { keys.add("flag_"+i); d[keys[i]]=i*17; }
    for(i=0;i<n;i++) {
        var k=keys[(i*97)%1024];
        d[k]+=1;
        s=(s*7+d[k])%1000003;
    }
    return s;
}
function saveLoad(n) {
    var v=%[], copy=%[], i, s=0;
    for(i=0;i<n;i++) v["read_"+i]=i+11;
    (Dictionary.assign incontextof copy)(v);
    for(i=0;i<n;i++) {
        var k="read_"+(i*113%n);
        s=(s*7+copy[k])%1000003;
        delete copy[k];
    }
    return s;
}
function scene(n) {
    var s=0, pad=[], names=[];
    for(var j=0;j<48;j++) names.add("menu_"+j);
    for(var page=0;page<n;page++) {
        var cards=%[], i;
        for(i=0;i<48;i++) {
            var b=(i%9==0 ? new Toggle(i) : new Button(i));
            b.move(2,3);
            cards[names[i]]=b;
            pad.add(b.action);
        }
        for(i=0;i<48;i++) {
            var key=names[i*17%48], p=cards[key];
            s=(s*7+p.x+p.y+pad[i](page))%1000003;
            delete cards[key];
        }
        pad.clear();
    }
    return s;
}
)VNR";

struct Trial {
    const char* id;
    int size;
};
constexpr Trial trials[] = {
    {"loopMath", 80000}, {"cardObjects", 1200}, {"arrays", 2500}, {"slots", 3000},
    {"lookup", 24000},   {"saveLoad", 2048},    {"scene", 40},
};
using Clock = std::chrono::steady_clock;
template <typename F> void measure(const char* name, int n, int passes, F execute) {
    long long expected = execute();
    for (int i = 0; i < passes; ++i) {
        auto start = Clock::now();
        long long value = execute();
        auto dt = std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count();
        if (value != expected)
            throw std::runtime_error("non-deterministic result");
        std::printf("%s %d %lld %lld\n", name, n, value, static_cast<long long>(dt));
    }
    std::fflush(stdout);
}
void report(const tjs_char* s) {
    for (; *s; ++s) {
        if (*s < 128)
            std::fputc(*s, stderr);
        else
            std::fprintf(stderr, "\\u%04x", unsigned(*s));
    }
    std::fputc('\n', stderr);
}
void run(int passes) {
    measure("cold", 32, passes, [] {
        int sum = 0;
        for (int i = 0; i < 32; i++) {
            int value = 0;
            if (vntjs::evaluate(u"function step(x){return x*3+7;}", "step", i, value) || value != i * 3 + 7)
                throw std::runtime_error("cold contract");
            sum += value;
        }
        return sum;
    });
    vntjs::VM vm;
    vm.ptr->ExecScript(program);
    auto* global = vm.ptr->GetGlobalNoAddRef();
    for (auto trial : trials) {
        std::string name(trial.id);
        std::u16string id(name.begin(), name.end());
        tjs_uint32 hint = 0;
        measure(trial.id, trial.size, passes, [&] {
            tTJSVariant result, arg(trial.size);
            tTJSVariant* args[] = {&arg};
            if (TJS_FAILED(global->FuncCall(0, id.c_str(), &hint, &result, 1, args, global)) ||
                result.Type() != tvtInteger)
                throw std::runtime_error(trial.id);
            return result.AsInteger();
        });
    }
}
} // namespace
int main(int argc, char** argv) {
    int passes = argc > 1 ? std::atoi(argv[1]) : 3;
    if (passes < 1 || passes > 200)
        return 2;
    try {
        run(passes);
        return 0;
    } catch (const TJS::eTJS& e) {
        report(e.GetMessage().c_str());
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s\n", e.what());
    } catch (...) {
        std::fprintf(stderr, "TJS2 error\n");
    }
    return 1;
}
