#include <jni.h>
#include "../native/rules.h"

extern "C" JNIEXPORT jlong JNICALL Java_local_vnruntime_host_Rules_lookup(JNIEnv*, jclass, jint index,
                                                                          jint arg) {
    int result = 0;
    if (vn_rule_result(index, arg, &result))
        return 0x100000000LL;
    return result;
}
