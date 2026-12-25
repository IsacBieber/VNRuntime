#pragma once
#include <vector>

// The rule adapter owns every TJS value it creates. An ordinary program
// embedding tTJS and retaining objects beyond Shutdown never enters a Scope.
namespace TJS {
class tTJS;
class tTJSInterCodeContext;
} // namespace TJS
namespace vntjs {
class Scope {
    using Code = TJS::tTJSInterCodeContext;
    static thread_local Scope* current;
    Scope* previous;
    TJS::tTJS* owner;
    std::vector<Code*> pending; // weak, removed on Finalize

  public:
    explicit Scope(TJS::tTJS* vm) noexcept;
    Scope(const Scope&) = delete;
    Scope& operator=(const Scope&) = delete;
    ~Scope();
    static void enter(Code* context) noexcept;
    static void leave(Code* context) noexcept;
    void close() noexcept;
    std::size_t remaining() const noexcept { return pending.size(); }
};
} // namespace vntjs
