#include <cstdlib>
extern "C" void* TVPKrkrzMalloc(size_t n) { return std::malloc(n); }
extern "C" void* TVPKrkrzRealloc(void* p, size_t n) { return std::realloc(p, n); }
extern "C" void TVPKrkrzFree(void* p) { std::free(p); }
