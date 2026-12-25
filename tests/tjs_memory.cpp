// A fresh process for each backend. The first 128 calls warm the loader.
// Private commit is a process metric; use LeakSanitizer separately for leaks.
#include "../native/tjs_eval.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#if defined(_WIN32)
#include <windows.h>
#include <psapi.h>
#endif

int main(int argc, char** argv) {
#if defined(_WIN32)
    const bool longRun = argc == 2 && std::strcmp(argv[1], "--persistent") == 0;
    const int step = longRun ? 1024 : 512, steps = 8;
    std::unique_ptr<vntjs::VM> vm;
    if (longRun) {
        vm = std::make_unique<vntjs::VM>();
        vm->ptr->ExecScript(uR"VNR(
            class Cell {
                var n=0,x=0,y=0,width=32,height=24,value=1,state=0,visible=1;
                function Cell(i) { n=i; x=(i+7)%13; }
                function get(){return n+value;}
                function hide(){visible=0;}
                function move(){x++;}
            }
            var seen=%[], keys=[];
            for(var i=0;i<512;i++) {
                var name="field_"+i;
                keys.add(name);
                seen[name]=i;
            }
            function update(page) {
                var cells=[], callbacks=[], sum=0;
                for(var j=0;j<48;j++) {
                    var k=keys[(page*61+j+8192)%512], cell=new Cell(j);
                    seen[k]=page;
                    cells.add(cell);
                    callbacks.add(cell.get);
                    sum+=callbacks[j]()+seen[k];
                }
                return sum;
            }
        )VNR");
    }
    unsigned sum = 0;
    for (int i = -128; i <= step * steps; i++) {
        if (i >= 0 && !(i % step)) {
            PROCESS_MEMORY_COUNTERS_EX stats{};
            stats.cb = sizeof(stats);
            if (!GetProcessMemoryInfo(GetCurrentProcess(),
                                      reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&stats), sizeof(stats)))
                return 2;
            std::printf("%d %llu %u\n", i, static_cast<unsigned long long>(stats.PrivateUsage), sum);
        }
        if (i == step * steps)
            break;
        int actual;
        if (longRun) {
            TJS::tTJSVariant result, arg(i);
            TJS::tTJSVariant* args[] = {&arg};
            auto* g = vm->ptr->GetGlobalNoAddRef();
            if (TJS_FAILED(g->FuncCall(0, u"update", nullptr, &result, 1, args, g)) ||
                result.Type() != TJS::tvtInteger || result.AsInteger() != 1176 + 48 * i)
                return 4;
            actual = int(result.AsInteger());
        } else {
            const int rc =
                vntjs::evaluate(u"function score(x){var d=%[v:x];return d.v*7+1;}", "score", i, actual);
            if (rc || actual != 7 * i + 1)
                return 3;
        }
        sum = sum * 31 + unsigned(actual);
    }
    return 0;
#else
    return 77;
#endif
}
