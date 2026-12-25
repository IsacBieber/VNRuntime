// Included in the private interpreter translation unit inside namespace TJS.
// The ABI packs variants at four bytes. Access the actual base subobject,
// never a reference to a potentially unaligned eight-byte union member.
namespace VnrRegisters {
using Cell = tTJSVariant_S;
static_assert(std::is_standard_layout_v<tTJSVariant> && std::is_base_of_v<Cell, tTJSVariant> &&
              sizeof(Cell) == sizeof(tTJSVariant));
static_assert(sizeof(tTVInteger) == sizeof(tjs_uint64));
inline Cell& cell(tTJSVariant& v) noexcept {
    // Standard-layout object and base subobject are pointer-interconvertible.
    return *reinterpret_cast<Cell*>(&v);
}
inline void copy(tTJSVariant& to, const tTJSVariant& from) {
    // Strings, octets, objects and their cleanup are always handled by TJS2.
    if (from.Type() == tvtInteger &&
        (to.Type() == tvtInteger || to.Type() == tvtVoid || to.Type() == tvtReal)) {
        auto value = from.AsInteger();
        cell(to).Integer = value;
        cell(to).vt = tvtInteger;
    } else {
        to.CopyRef(from);
    }
}
template <int Op> inline bool update(tTJSVariant& a, const tTJSVariant& b) {
    if constexpr (Op == VM_ADD || Op == VM_MOD) {
        if (a.Type() != tvtInteger || b.Type() != tvtInteger)
            return false;
        const auto right = b.AsInteger(), left = a.AsInteger();
        if constexpr (Op == VM_MOD) {
            if (right <= 0)
                return false;
            cell(a).Integer = left % right;
        } else {
            cell(a).Integer = tTVInteger(tjs_uint64(left) + tjs_uint64(right));
        }
        return true;
    }
    return false;
}
inline void increment(tTJSVariant& a) {
    if (a.Type() == tvtInteger)
        cell(a).Integer = tTVInteger(tjs_uint64(a.AsInteger()) + 1);
    else
        a.increment();
}
inline bool less(const tTJSVariant& a, const tTJSVariant& b) {
    if (a.Type() == tvtInteger && b.Type() == tvtInteger)
        return a.AsInteger() < b.AsInteger();
    return a.GreaterThan(b);
}
} // namespace VnrRegisters
