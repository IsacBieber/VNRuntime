// Identical inputs, including stale hints, are replayed against both
// backends. Order is part of the observable result, not just key membership.
#include "../native/tjs_eval.h"
#include "tjsObject.h"
#include <cstdio>
#include <random>
#include <stdexcept>
#include <vector>

namespace {
using namespace TJS;
void check(bool ok, const char* msg) {
    if (!ok)
        throw std::runtime_error(msg);
}
struct Trace final : tTJSDispatch {
    std::uint64_t digest = 0;
    int emitted = 0, snapshots = 0, operations = 0;
    void fold(std::uint64_t value) { digest = (digest * 1099511628211ULL) ^ value; }
    tjs_error TJS_INTF_METHOD FuncCall(tjs_uint32, const tjs_char*, tjs_uint32*, tTJSVariant* result,
                                       tjs_int count, tTJSVariant** args, iTJSDispatch2*) override {
        check(count == 3 && args[2]->Type() == tvtInteger, "enum value");
        fold(++emitted);
        for (auto* p = args[0]->GetString(); *p; ++p)
            fold(*p);
        fold(args[1]->AsInteger());
        fold(args[2]->AsInteger());
        *result = 1;
        return TJS_S_OK;
    }
    void snapshot(tTJSCustomObject* object, int size) {
        int old = emitted;
        tTJSVariantClosure cb(this, nullptr);
        check(TJS_SUCCEEDED(object->EnumMembers(TJS_IGNOREPROP, &cb, object)), "enumeration");
        check(emitted - old == size && object->Count == size, "member count");
        fold(++snapshots);
        fold(size);
    }
};

void mutate(Trace& trace, int bits) {
    std::mt19937 rnd(123 + bits);
    auto* obj = new tTJSCustomObject(bits);
    constexpr int n = 1429;
    std::vector<std::u16string> keys(n);
    std::vector<int> values(n);
    std::vector<tjs_uint32> hints(n);
    int size = 0;
    for (int i = 0; i < n; i++) {
        auto s = std::to_string(i * 173);
        keys[i] = u"member_\u4e66_" + std::u16string(s.begin(), s.end());
    }
    auto set = [&](int i) {
        int a = 1 + int(rnd() % 1000000);
        tTJSVariant v(a);
        tjs_uint32 flags = TJS_MEMBERENSURE | ((i % 3 == 1) ? TJS_HIDDENMEMBER : 0) |
                           ((a % 5 == 0) ? TJS_STATICMEMBER : 0);
        const auto* k = keys[i].c_str();
        tjs_error rc;
        if (a % 2) {
            tTJSVariant name(k);
            rc = obj->PropSetByVS(flags, name.AsStringNoAddRef(), &v, obj);
        } else {
            rc = obj->PropSet(flags, k, &hints[i], &v, obj);
        }
        check(TJS_SUCCEEDED(rc), "insert");
        if (!values[i])
            ++size;
        values[i] = a;
        ++trace.operations;
    };
    auto read = [&](int i) {
        if ((rnd() % 3) == 0)
            hints[i] = rnd();
        tTJSVariant result;
        auto rc = obj->PropGet(0, keys[i].c_str(), &hints[i], &result, obj);
        if (values[i])
            check(TJS_SUCCEEDED(rc) && result.AsInteger() == values[i], "lookup");
        else
            check(rc == TJS_E_MEMBERNOTFOUND, "removed");
        trace.fold(values[i]);
        ++trace.operations;
    };
    for (int i = 0; i < n; i++) {
        set(i);
        if (size < 12 || (size & 31) < 2 || (size & 31) == 31)
            trace.snapshot(obj, size);
    }
    for (int r = 0; r < 24000; r++) {
        int i = int(rnd() % n);
        switch (rnd() % 6) {
        case 0:
        case 1:
            set(i);
            break;
        case 2: {
            auto rc = obj->DeleteMember(0, keys[i].c_str(), &hints[i], obj);
            check(values[i] ? TJS_SUCCEEDED(rc) : rc == TJS_E_MEMBERNOTFOUND, "erase");
            if (values[i])
                --size;
            values[i] = 0;
            ++trace.operations;
            break;
        }
        case 3:
            if (values[i]) {
                tTJSVariant result;
                auto rc = obj->Operation(TJS_OP_INC, keys[i].c_str(), &hints[i], &result, nullptr, obj);
                check(TJS_SUCCEEDED(rc) && result.AsInteger() == ++values[i], "operation");
                ++trace.operations;
                break;
            }
            [[fallthrough]];
        default:
            read(i);
        }
        if (r % 997 == 0) {
            obj->RebuildHash(r % 2 ? 1 : size);
            trace.snapshot(obj, size);
        }
        if (r % 199 == 0)
            trace.snapshot(obj, size);
    }
    for (int i = n; i--;)
        read(i);
    trace.snapshot(obj, size);
    for (int count : {0, 1, 7, 10, 11, 63, 64, 65, 256, 513, 17}) {
        obj->Clear();
        std::fill(values.begin(), values.end(), 0);
        size = 0;
        for (int i = 0; i < count; i++)
            set(i);
        trace.snapshot(obj, size);
    }
    obj->Release();
}

constexpr auto program = uR"VNR(
class Row {
    var key=0, text="v", n=1, x=0, y=0, z=0, kept=3, hidden=9;
    function Row(v){ key=v; }
    function value(){ return key+n; }
    function twice(){ return 2*value(); }
    property scaled { getter(){return key*2;} setter(v){key=v+1;} }
}
class Derived extends Row {
    function Derived(k){ super.Row(k); }
    function value(){ return key+7; }
}
function checkRow(seed) {
    var row=new Derived(seed);
    if(row.value()!=seed+7) throw new Exception("constructor");
    row.scaled=9;
    if(row.scaled!=20 || row.value()!=17) throw new Exception("property");
    var f=row.value;
    delete row.value;
    row.value=function(){return this.key+91;} incontextof row;
    if(f()!=17 || row.value()!=101) throw new Exception("binding");
    var d=%[], a=[1,2,3], b=[];
    b.assign(a);
    for(var i=0;i<30;i++) {a.add(i);d["id"+i]=i;}
    if(a.count!=33 || b.count!=3 || a[1]!=2) throw new Exception("array");
    var q=%[];
    (Dictionary.assign incontextof q)(d);
    delete d.id2;
    if(q.id2!=2 || d.id2!==void) throw new Exception("dictionary");
    var mixed=[void,1,-5,2.5,"17",-29,-6.5,"5"];
    var x=seed%7-3, acc=0, failed=0;
    for(var i=0;i<128;i++) {
        var v=mixed[(seed+i)%mixed.count], w=v;
        w+=x;
        acc=(acc*7+int(w)+int(w<4)+(i*x)%23)%1000003;
        var y=v; y++;
        acc+=int(y);
        if(i%4==0) x++;
    }
    try { var z=seed; z%=0; } catch(e) { failed++; }
    try { throw new Exception("test"); } catch(e) { failed++; }
    if(failed!=2) throw new Exception("exceptions");
    return acc+q.id2+row.value()+f();
}
)VNR";

#ifdef VNR_TJS_SCOPE
// A mutating callback is allowed to remove its own property. Keep no
// reference in the test after publishing the binding.
struct SelfRemoving final : tTJSDispatch {
    int& step;
    int mode;
    SelfRemoving(int& state, int type) : step(state), mode(type) {}
    ~SelfRemoving() override { step += 100; }
    void erase(iTJSDispatch2* obj) {
        check(obj && TJS_SUCCEEDED(obj->DeleteMember(0, u"control", nullptr, obj)), "detach");
        check(step == 0, "callback lifetime");
        ++step;
    }
    tjs_error TJS_INTF_METHOD PropGet(tjs_uint32, const tjs_char*, tjs_uint32*, tTJSVariant* out,
                                      iTJSDispatch2* obj) override {
        erase(obj);
        *out = 9;
        return mode == 3 ? TJS_E_NOTIMPL : TJS_S_OK;
    }
    tjs_error TJS_INTF_METHOD PropSet(tjs_uint32, const tjs_char*, tjs_uint32*, const tTJSVariant* arg,
                                      iTJSDispatch2* obj) override {
        if (mode == 2) {
            check(step == 1 && arg->AsInteger() == 10, "compound callback");
            ++step;
        } else {
            erase(obj);
        }
        return mode == 1 ? TJS_E_NOTIMPL : TJS_S_OK;
    }
};
struct RefreshOnDrop final : tTJSDispatch {
    tTJSCustomObject* table;
    explicit RefreshOnDrop(tTJSCustomObject* obj) : table(obj) {}
    ~RefreshOnDrop() override {
        table->Clear();
        tTJSVariant value(73);
        table->PropSet(TJS_MEMBERENSURE, u"changed", nullptr, &value, table);
    }
};
void finalizers() {
    vntjs::VM vm;
    for (int pass = 0; pass < 24; pass++) {
        auto* obj = new tTJSCustomObject(1);
        for (int i = 0; i < pass * 7; i++) {
            auto key = std::to_string(i);
            tTJSVariant v(i);
            obj->PropSet(TJS_MEMBERENSURE, std::u16string(key.begin(), key.end()).c_str(), nullptr, &v,
                         obj);
        }
        {
            auto* callback = new RefreshOnDrop(obj);
            tTJSVariant value(callback, nullptr);
            callback->Release();
            check(TJS_SUCCEEDED(
                      obj->PropSet(TJS_MEMBERENSURE | TJS_IGNOREPROP, u"entry", nullptr, &value, obj)),
                  "register");
        }
        check(TJS_SUCCEEDED(obj->DeleteMember(0, u"entry", nullptr, obj)), "erase finalizer");
        tTJSVariant result;
        check(obj->Count == 1 && TJS_SUCCEEDED(obj->PropGet(0, u"changed", nullptr, &result, obj)) &&
                  result.AsInteger() == 73,
              "reentrant clear");
        obj->Release();
    }
    std::puts("finalizers 24");
}
void callbacks() {
    vntjs::VM vm;
    for (int pass = 0; pass < 64; pass++) {
        auto* obj = new tTJSCustomObject();
        for (int mode = 0; mode < 4; mode++) {
            int step = 0;
            {
                auto* property = new SelfRemoving(step, mode);
                tTJSVariant value(property, obj);
                property->Release();
                check(TJS_SUCCEEDED(obj->PropSet(TJS_MEMBERENSURE | TJS_IGNOREPROP, u"control", nullptr,
                                                 &value, obj)),
                      "attach");
            }
            tTJSVariant arg(42), name(u"control"), out;
            tjs_error rc;
            if (mode >= 2)
                rc = obj->Operation(TJS_OP_INC, u"control", nullptr, &out, nullptr, obj);
            else if (pass % 2)
                rc = obj->PropSet(0, u"control", nullptr, &arg, obj);
            else
                rc = obj->PropSetByVS(0, name.AsStringNoAddRef(), &arg, obj);
            check((mode % 2) ? rc == TJS_E_MEMBERNOTFOUND : TJS_SUCCEEDED(rc), "callback status");
            check(step == (mode == 2 ? 102 : 101) && obj->Count == 0, "callback destruction");
        }
        obj->Release();
    }
    std::puts("callbacks 256");
}
#endif

void run() {
    Trace trace;
    {
        vntjs::VM outer;
        for (int bits : {2, 3, 5, 9})
            mutate(trace, bits);
        std::printf("members %d %d %d %llu\n", trace.operations, trace.snapshots, trace.emitted,
                    static_cast<unsigned long long>(trace.digest));
        check(trace.digest == 5822867056299464761ULL, "upstream member order");
        outer.ptr->ExecScript(program);
        std::fflush(stdout);
        for (int i = 0; i < 192; i++) {
            tTJSVariant result, arg(i);
            tTJSVariant* params[] = {&arg};
            auto* g = outer.ptr->GetGlobalNoAddRef();
            try {
                check(TJS_SUCCEEDED(g->FuncCall(0, u"checkRow", nullptr, &result, 1, params, g)), "script");
            } catch (const TJS::eTJSScriptError& e) {
                std::fprintf(stderr, "seed %d line %d\n", i, e.GetSourceLine());
                throw;
            }
            check(result.Type() == tvtInteger, "script result");
            trace.fold(result.AsInteger());
            if (i % 8 == 0) {
                vntjs::VM inner;
                inner.ptr->ExecScript(u"var seed=23; function get(){return seed;}");
                tTJSVariant r;
                inner.ptr->EvalExpression(u"get()", &r);
                check(r.AsInteger() == 23, "nested VM");
            }
        }
    }
    for (int i = 0; i < 250; i++) {
        int answer = -99;
        check(vntjs::evaluate(u"var count=2; function nextValue(x){count++;return count+x;}", "nextValue",
                              i, answer) == 0 &&
                  answer == i + 3,
              "isolation");
        check(vntjs::evaluate(u"function bad(n){return n+0.25;}", "bad", i, answer) == 3 && answer == i + 3,
              "reject");
        check(vntjs::evaluate(u"function fails(n){throw new Exception('intentional');}", "fails", i,
                              answer) == 4 &&
                  answer == i + 3,
              "exception");
        trace.fold(answer);
    }
    check(trace.digest == 16076334172025266759ULL, "upstream scripts");
    std::printf("scripts 192 nested 24 evaluations 750 digest %llu\n",
                static_cast<unsigned long long>(trace.digest));
}
} // namespace
int main() {
    try {
        run();
#ifdef VNR_TJS_SCOPE
        callbacks();
        finalizers();
#endif
        return 0;
    } catch (const TJS::eTJS& e) {
        for (auto* p = e.GetMessage().c_str(); *p; ++p)
            std::fputc(*p < 128 ? *p : '?', stderr);
        std::fputc('\n', stderr);
    } catch (const std::exception& e) {
        std::fprintf(stderr, "%s\n", e.what());
    } catch (...) {
        std::fprintf(stderr, "Unexpected TJS2 exception\n");
    }
    return 1;
}
