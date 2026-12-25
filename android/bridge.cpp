#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include "vn.h"
#include "contract.h"

namespace {
struct Holder {
    unsigned char* program;
    void* engine;
    unsigned status;
};
Holder* get(jlong h) { return reinterpret_cast<Holder*>(static_cast<uintptr_t>(h)); }
void dispose(Holder* obj) {
    if (!obj)
        return;
    free(obj->program);
    free(obj->engine);
    free(obj);
}
} // namespace
#define JNI_METHOD(T, name) extern "C" JNIEXPORT T JNICALL Java_local_vnruntime_host_Core_##name
JNI_METHOD(jlong, create)(JNIEnv* env, jclass, jbyteArray data) {
    if (!data)
        return 0;
    const jsize size = env->GetArrayLength(data);
    if (size <= 0 || static_cast<unsigned>(size) > Size::MAX_PROGRAM)
        return 0;
    auto* obj = static_cast<Holder*>(calloc(1, sizeof(Holder)));
    if (!obj)
        return 0;
    obj->program = static_cast<unsigned char*>(malloc(size));
    obj->engine = malloc(vn_size());
    if (!obj->program || !obj->engine) {
        dispose(obj);
        return 0;
    }
    env->GetByteArrayRegion(data, 0, size, reinterpret_cast<jbyte*>(obj->program));
    if (env->ExceptionCheck()) {
        dispose(obj);
        return 0;
    }
    obj->status = vn_open(obj->engine, obj->program, size);
    return static_cast<jlong>(reinterpret_cast<uintptr_t>(obj));
}
JNI_METHOD(void, release)(JNIEnv*, jclass, jlong h) { dispose(get(h)); }
JNI_METHOD(jint, status)(JNIEnv*, jclass, jlong h) { return h ? get(h)->status : Fault::UNAVAILABLE; }
JNI_METHOD(jint, error)(JNIEnv*, jclass, jlong h) { return h ? vn_error_pc(get(h)->engine) : 0; }
JNI_METHOD(jint, advance)(JNIEnv*, jclass, jlong h, jint action, jint value, jint token) {
    return h ? vn_event(get(h)->engine, action, value, token) : Fault::UNAVAILABLE;
}
JNI_METHOD(jintArray, words)(JNIEnv* env, jclass, jlong h, jboolean history) {
    if (!h)
        return nullptr;
    void* m = get(h)->engine;
    unsigned frame[Size::VIEW], rows[4 * Size::HISTORY];
    if (vn_view(m, frame, Size::VIEW))
        return nullptr;
    const unsigned n = history ? frame[View::HISTORY] * 4 : Size::VIEW;
    if (history && vn_history(m, rows, n))
        return nullptr;
    jintArray output = env->NewIntArray(n);
    if (output)
        env->SetIntArrayRegion(output, 0, n, reinterpret_cast<jint*>(history ? rows : frame));
    return output;
}
JNI_METHOD(jint, recordSize)(JNIEnv*, jclass) { return vn_save_size(); }
JNI_METHOD(jint, transfer)(JNIEnv* env, jclass, jlong h, jbyteArray buf, jint mode) {
    if (!h || !buf || env->GetArrayLength(buf) != static_cast<jsize>(vn_save_size()))
        return Fault::SAVE_FORMAT;
    jbyte* ptr = env->GetByteArrayElements(buf, nullptr);
    if (!ptr)
        return Fault::UNAVAILABLE;
    auto* m = get(h)->engine;
    const auto code = mode == 0   ? vn_save(m, ptr, vn_save_size())
                      : mode == 1 ? vn_restore(m, ptr, vn_save_size())
                                  : vn_validate_save(m, ptr, vn_save_size());
    env->ReleaseByteArrayElements(buf, ptr, mode || code ? JNI_ABORT : 0);
    return code;
}
