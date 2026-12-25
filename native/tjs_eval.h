#pragma once
#include "tjsCommHead.h"
#include "tjs.h"
#include "tjsError.h"
#include <cstdint>
#include <string>
#ifdef VNR_TJS_SCOPE
#include "vn_scope.h"
#include "tjsGlobalStringMap.h"
#include "tjsLex.h"
#endif

// One clean VM per evaluation, shared by the offline table compiler and
// the native contract verifier. The caller serializes access to TJS2.
namespace vntjs {
struct VM {
    TJS::tTJS* ptr = new TJS::tTJS();
#ifdef VNR_TJS_SCOPE
    Scope scope{ptr};
#endif
    VM(const VM&) = delete;
    VM() = default;
    ~VM() {
        try {
            ptr->Shutdown();
#ifdef VNR_TJS_SCOPE
            scope.close();
#endif
        } catch (...) {
        }
        ptr->Release();
    }
};
#ifdef VNR_TJS_SCOPE
// Only the trusted rule adapter holds these references. Interned names and
// lexer tokens are shared by TJS2 already. No VM, call stack, user object or
// property value is stored here. Calls into TJS2 are externally serialized.
struct RuleSymbols {
    RuleSymbols() {
        TJS::TJSAddRefGlobalStringMap();
        try {
            TJS::TJSReservedWordsHashAddRef();
        } catch (...) {
            TJS::TJSReleaseGlobalStringMap();
            throw;
        }
    }
    ~RuleSymbols() {
        TJS::TJSReservedWordsHashRelease();
        TJS::TJSReleaseGlobalStringMap();
    }
    RuleSymbols(const RuleSymbols&) = delete;
    RuleSymbols& operator=(const RuleSymbols&) = delete;
};
#endif

inline int evaluate(const char16_t* source, const char* id, int input, int& output) {
    try {
        VM vm;
#ifdef VNR_TJS_SCOPE
        static const RuleSymbols symbols;
#endif
        vm.ptr->ExecScript(source);
        // The build contract only allows ASCII function identifiers. Invoke
        // the registered function directly, without compiling an expression.
        const std::u16string name(id, id + std::char_traits<char>::length(id));
        TJS::tTJSVariant r, argument(input);
        TJS::tTJSVariant* args[] = {&argument};
        auto* global = vm.ptr->GetGlobalNoAddRef();
        if (TJS_FAILED(global->FuncCall(0, name.c_str(), nullptr, &r, 1, args, global)))
            return 4;
        if (r.Type() != TJS::tvtInteger)
            return 3;
        const auto n = r.AsInteger();
        if (n < INT32_MIN || n > INT32_MAX)
            return 3;
        output = int(n);
        return 0;
    } catch (...) {
        return 4;
    }
}
} // namespace vntjs
