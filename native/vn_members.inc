// Private to the staged tjsObject.cpp. Preserve the TJS class layout and
// original enumeration chains. The additional buckets only index overflow
// symbols. They never own a symbol, reference a value, or store a TJS hint.
namespace VnrOrdered {
using Symbol = tTJSCustomObject::tTJSSymbolData;

// Finalizers may run arbitrary script. Detach every symbol before releasing
// its references in the same order as TJS2. Most objects never need a heap
// allocation for this list, even if they contain thousands of integer fields.
class ReleaseList {
    static constexpr size_t small = 64;
    iTJSDispatch2* local[small];
    size_t used = 0;
    std::vector<iTJSDispatch2*> heap;

  public:
    void push_back(iTJSDispatch2* value) {
        if (used < small) {
            local[used++] = value;
            return;
        }
        if (used == small) {
            heap.reserve(2 * small);
            heap.assign(local, local + small);
        }
        heap.push_back(value);
        ++used;
    }
    iTJSDispatch2** begin() { return used <= small ? local : heap.data(); }
    iTJSDispatch2** end() { return begin() + used; }
};

struct Link final : Symbol {
    Symbol* prev = nullptr;
    Link* sibling = nullptr;
};
inline Link* asLink(Symbol* p) noexcept { return static_cast<Link*>(p); }

// Stable node addresses even when an object's auxiliary index grows.
// The symbol's own Destory() runs before its storage can be recycled.
struct alignas(Link) Block {
    Block* next;
    size_t used, capacity;
    Link* nodes;
    const bool initial;
    static Block* create(Block* first, size_t reserve = 0) {
        static_assert(std::is_trivially_destructible<Link>::value,
                      "bulk member storage requires trivially destructible entries");
        const size_t cap =
            reserve ? reserve
                    : (!first || first->initial ? 4 : (first->capacity < 64 ? 4 * first->capacity : 64));
        if (cap > (SIZE_MAX - sizeof(Block)) / sizeof(Link))
            throw std::bad_alloc();
        auto* raw = static_cast<unsigned char*>(::operator new(sizeof(Block) + cap * sizeof(Link)));
        Block* block = ::new (raw) Block{first, 0, cap, nullptr, reserve != 0};
        // Placement array new. Link is trivial to destroy. SelfClear still
        // initializes the base symbol before the first use, including reuse.
        try {
            block->nodes = ::new (raw + sizeof(Block)) Link[cap];
        } catch (...) {
            block->~Block();
            ::operator delete(raw);
            throw;
        }
        return block;
    }
    void dispose() noexcept {
        this->~Block();
        ::operator delete(this);
    }
};
static_assert(alignof(Block) <= alignof(std::max_align_t), "block alignment");

struct alignas(Symbol) Header {
    Block* blocks = nullptr;
    Link* spare = nullptr;
    void reserveInitial(size_t count) {
        if (count && !blocks)
            blocks = Block::create(nullptr, count);
    }
    Link* take() {
        if (spare) {
            auto* n = spare;
            spare = n->sibling;
            n->sibling = nullptr;
            return n;
        }
        if (!blocks || blocks->used == blocks->capacity)
            blocks = Block::create(blocks);
        return &blocks->nodes[blocks->used++];
    }
    void put(Symbol* p) noexcept {
        auto* n = asLink(p);
        n->sibling = spare;
        spare = n;
    }
    void resetNodes() noexcept {
        spare = nullptr;
        while (blocks) {
            auto* current = blocks;
            blocks = current->next;
            current->dispose();
        }
    }
    Link** heads = nullptr;
    size_t capacity = 0;
    void clear() noexcept {
        delete[] heads;
        heads = nullptr;
        capacity = 0;
    }
};
static_assert(std::is_trivially_destructible<Symbol>::value, "symbol cleanup changed");
static_assert(alignof(Header) <= alignof(std::max_align_t), "unsupported alignment");
inline Header& header(Symbol* roots) noexcept {
    return *reinterpret_cast<Header*>(reinterpret_cast<unsigned char*>(roots) - sizeof(Header));
}
inline Symbol* allocate(size_t n) {
    if (n > (SIZE_MAX - sizeof(Header)) / sizeof(Symbol))
        throw std::bad_alloc();
    auto* raw = static_cast<unsigned char*>(::operator new(sizeof(Header) + n * sizeof(Symbol)));
    static_assert(std::is_trivially_default_constructible<Symbol>::value, "unexpected symbol initializer");
    ::new (raw) Header{};
    return ::new (raw + sizeof(Header)) Symbol[n];
}
inline void release(Symbol* roots) noexcept {
    auto* h = &header(roots);
    h->clear();
    h->resetNodes();
    h->~Header();
    ::operator delete(h);
}
inline size_t slot(tjs_uint32 hash, size_t capacity) noexcept {
    return (hash ^ (hash >> 16)) & (capacity - 1);
}
inline void linkFront(Symbol* root, Symbol* sym) noexcept {
    auto* entry = asLink(sym);
    entry->prev = root;
    entry->Next = root->Next;
    if (entry->Next)
        asLink(entry->Next)->prev = entry;
    root->Next = entry;
}
inline void unlink(Symbol* before, Symbol* sym) noexcept {
    before->Next = sym->Next;
    if (sym->Next)
        asLink(sym->Next)->prev = before;
}
inline void push(Header& h, Link* node) noexcept {
    auto& head = h.heads[slot(node->Hash, h.capacity)];
    node->sibling = head;
    head = node;
}
inline void added(Symbol* roots, size_t n, size_t count, Symbol* root, Symbol* sym) noexcept {
    if (count < 64 && !header(roots).heads)
        return;
    auto& h = header(roots);
    if (count > h.capacity && count > 2 * n) {
        size_t capacity = 128;
        // An auxiliary index is optional, including on 32-bit targets.
        if (count > (SIZE_MAX / sizeof(Link*)) / 4) {
            if (h.heads && sym != root)
                push(h, asLink(sym));
            return;
        }
        while (capacity < 2 * count)
            capacity *= 2;
        auto** heads = new (std::nothrow) Link*[capacity]();
        if (heads) {
            h.clear();
            h.heads = heads;
            h.capacity = capacity;
            for (size_t i = 0; i < n; ++i)
                for (auto* d = roots[i].Next; d; d = d->Next)
                    if (d->SymFlags & TJS_SYMBOL_USING)
                        push(h, asLink(d));
            return;
        }
    }
    if (h.heads && sym != root)
        push(h, asLink(sym));
}
inline void remove(Symbol* roots, Symbol* sym) noexcept {
    auto& h = header(roots);
    if (!h.heads)
        return;
    auto** ptr = h.heads + slot(sym->Hash, h.capacity);
    while (*ptr && *ptr != sym)
        ptr = &(*ptr)->sibling;
    if (*ptr)
        *ptr = (*ptr)->sibling;
}
inline Symbol* lookup(Header& h, Symbol* root, const tjs_char* name, tjs_uint32 hash, bool promote = true) {
    for (auto* d = h.heads[slot(hash, h.capacity)]; d; d = d->sibling) {
        if (d->Hash != hash || !(d->SymFlags & TJS_SYMBOL_USING) || !d->NameMatch(name))
            continue;
        // The legacy Find promotes only the fourth or later overflow entry.
        auto* p = d->prev;
        if (promote && p != root && p != root->Next && p != root->Next->Next) {
            unlink(p, d);
            linkFront(root, d);
        }
        return d;
    }
    return (root->Hash == hash && (root->SymFlags & TJS_SYMBOL_USING) && root->NameMatch(name)) ? root
                                                                                                : nullptr;
}
} // namespace VnrOrdered

// Register directly into the same ordered chains and pool used by Add.
namespace VnrMembers {
using Object = tTJSCustomObject;
using Symbol = Object::tTJSSymbolData;
struct Flags : Object {
    // Obtain a pointer to the inherited flag without casting an instance
    // to a derived type or modifying the public engine ABI.
    static bool missing(const Object& object) { return object.*(&Flags::CallMissing); }
};
} // namespace VnrMembers

bool VnrBindFresh(tTJSCustomObject& source, iTJSDispatch2* target, bool script, bool createdNative) {
    using namespace VnrMembers;
    if (!target || &source == target || source.Count < 8 || source.Count > 256 || source.IsInvalidated ||
        source.IsInvalidating)
        return false;
    // Only accept an eager, newly created built-in Array. The caller has
    // already offered lazy binding. Array indices require the original setter.
    const bool array = createdNative && !script && typeid(source) == typeid(tTJSArrayClass) &&
                       typeid(*target) == typeid(tTJSArrayObject);
    // Plain dictionaries inherit the same PropSetByVS. They often
    // expose only static entries and two hidden script helpers. Avoid
    // creating arguments for each of the static callbacks.
    const bool dictionary = createdNative && !script && typeid(source) == typeid(tTJSDictionaryClass) &&
                            typeid(*target) == typeid(tTJSDictionaryObject);
    if (script ? typeid(*target) != typeid(Object) : !array && !dictionary)
        return false;
    auto& dest = *static_cast<Object*>(target);
    if (dest.Count || dest.HashSize != 8 || dest.HashMask != 7 || dest.IsInvalidated ||
        dest.IsInvalidating || Flags::missing(dest))
        return false;
    for (int i = 0; i < 8; ++i)
        if (dest.Symbols[i].SymFlags || dest.Symbols[i].Next)
            return false;

    // Enumerate the current source in exactly the order of InternalEnumMembers.
    // No pointers survive this registration. Skip static fields and reserve
    // precisely one overflow slot per name beyond the first in each bucket.
    const Symbol* fields[256];
    unsigned n = 0, extra = 0, occupied = 0;
    auto visit = [&](const Symbol* s) {
        if ((s->SymFlags & (TJS_SYMBOL_USING | TJS_SYMBOL_STATIC)) != TJS_SYMBOL_USING)
            return true;
        if (n == 256 || !s->Name)
            return false;
        if (array) {
            auto c = *s->GetName();
            if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'))
                return false;
        }
        const unsigned bit = 1u << (s->Hash & 7);
        if (occupied & bit)
            ++extra;
        occupied |= bit;
        fields[n++] = s;
        return true;
    };
    for (int i = 0; i < source.HashSize; ++i) {
        const auto* root = source.Symbols + i;
        for (auto* d = root->Next; d; d = d->Next)
            if (!visit(d))
                return false;
        if (!visit(root))
            return false;
    }
    if (n < 8 && !dictionary)
        return false;
    auto& pool = VnrOrdered::header(dest.Symbols);
    if (pool.blocks || pool.heads)
        return false;
    try {
        pool.reserveInitial(extra);
    } catch (const std::bad_alloc&) {
        return false;
    }
    for (unsigned i = 0; i < n; ++i) {
        auto& item = *fields[i];
        auto* root = dest.Symbols + (item.Hash & 7);
        auto* slot = root;
        if (root->SymFlags & TJS_SYMBOL_USING) {
            slot = pool.take();
            slot->SelfClear();
            VnrOrdered::linkFront(root, slot);
        }
        slot->SetName(item.Name, item.Hash);
        *item.Name->GetHint() = item.Hash;
        slot->SymFlags |= TJS_SYMBOL_INIT | TJS_SYMBOL_USING | (item.SymFlags & TJS_SYMBOL_HIDDEN);
        ++dest.Count;
        // Preserve the native vs script distinction for previously bound
        // closures, and the self-reference adjustment in CheckObjectClosureAdd.
        auto& value = *reinterpret_cast<tTJSVariant*>(&slot->Value);
        value.CopyRef(*reinterpret_cast<const tTJSVariant*>(&item.Value));
        if (value.Type() == tvtObject) {
            if (script || !value.AsObjectThisNoAddRef())
                value.ChangeClosureObjThis(target);
            if (value.AsObjectThisNoAddRef() == target)
                target->Release();
        }
    }
    // Build at most once after the complete batch, before any lookup.
    VnrOrdered::added(dest.Symbols, dest.HashSize, dest.Count, dest.Symbols, dest.Symbols);
    return true;
}
