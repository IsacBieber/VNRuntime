#pragma once
// Upstream releases regex caches in Shutdown even when TJS_NO_REGEXP is selected.
// There is no cache in this optional minimal build.
#if defined(TJS_NO_REGEXP)
namespace TJS {
inline void TJSReleaseRegex() {}
} // namespace TJS
#endif
