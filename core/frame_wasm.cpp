#include "vn_frame.h"
#include "vn_input.h"

// The Canvas presenter calls this independent 2 KiB module locally on Web
// and in WebView. No JNI round trip per animation frame. No engine memory.
namespace {
using namespace vnframe;
Rect io[Plan::capacity];
}
extern "C" {
int vn_input_end(int profile, double up, double peakX, double peakY) {
    if (profile != 0 && profile != 1) return 0;
    return static_cast<int>((profile ? vninput::scene : vninput::css).resolve(up,peakX,peakY));
}
int vn_frame_version() { return 1; }
int vn_frame_capacity() { return Plan::capacity; }
Rect* vn_frame_buffer() { return io; }
int vn_frame_plan(int w, int h, int n, int fee) {
    if (w < 1 || h < 1 || w > 32768 || h > 32768 || n < 0 || n > Plan::capacity || fee < 0)
        return -1;
    Plan plan(w, h, unsigned(fee));
    for (int i=0;i<n;i++) plan.add(io[i]);
    plan.finish();
    for (int i=0;i<plan.count();i++) io[i]=plan[i];
    return plan.count();
}
}
