// Included once, after the TJS2 compiler headers and outside namespace TJS.
#include "vn_scope.h"
namespace vntjs {
thread_local Scope* Scope::current = nullptr;
Scope::Scope(TJS::tTJS* vm) noexcept : previous(current), owner(vm) { current = this; }
Scope::~Scope() {
    auto** link = &current;
    while (*link && *link != this)
        link = &(*link)->previous;
    if (*link)
        *link = previous;
}
void Scope::enter(Code* code) noexcept {
    for (auto* s = current; s; s = s->previous) {
        if (s->owner != code->GetBlock()->GetTJS())
            continue;
        try {
            s->pending.push_back(code);
        } catch (...) { /* allocation failure leaves ordinary reference counting intact */
        }
        return;
    }
}
void Scope::leave(Code* code) noexcept {
    for (auto* s = current; s; s = s->previous) {
        if (s->owner != code->GetBlock()->GetTJS())
            continue;
        auto& list = s->pending;
        for (size_t i = list.size(); i > 0; --i) {
            if (list[i - 1] != code)
                continue;
            list[i - 1] = list.back();
            list.pop_back();
            return;
        }
        return;
    }
}
void Scope::close() noexcept {
    // Called only after Shutdown has dropped the globals and expression
    // cache. A compiled child can retain its parent through Parent, while
    // its parent owns the child through DataArea. Pin the code and block
    // during ordinary invalidation. Recursive releases update pending.
    while (!pending.empty()) {
        Code* code = pending.back();
        auto* block = code->GetBlock();
        block->AddRef();
        code->AddRef();
        try {
            if (TJS_FAILED(code->Invalidate(0, nullptr, nullptr, code)))
                leave(code);
        } catch (...) {
            leave(code);
        }
        code->Release();
        block->Release();
    }
}
} // namespace vntjs
