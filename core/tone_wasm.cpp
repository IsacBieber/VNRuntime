#include "vn_tone.h"

// One bounded tile per instance. Do not expose pointer or capacity parameters
// to callers, and never allocate an image-sized heap.
namespace {
alignas(16) unsigned char tile[128 * 1024];
}
extern "C" {
unsigned char* vn_tone_buffer() { return tile; }
unsigned vn_tone_capacity() { return sizeof(tile); }
int vn_tone(unsigned size, int r, int g, int b) {
    return size <= sizeof(tile) && size % 4 == 0 && vnr::shiftRGBA(tile, size / 4, r, g, b);
}
}
