#!/usr/bin/env bash
# Run from the repository root on Linux or WSL.
set -euo pipefail
mkdir -p out/host
g++ -fno-pie -no-pie -std=c++17 -O1 -g -Wall -Wextra -Werror -fno-omit-frame-pointer -fsanitize=address,undefined \
    -fno-sanitize-recover=all -Icore core/vn.cpp tests/sanitize.cpp -o out/host/sanitize
ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 out/host/sanitize out/kag.vnb out/bgi.vnb out/lantern/story0.vnb >out/sanitize.json
cat out/sanitize.json
g++ -fno-pie -no-pie -std=c++17 -O1 -g -Wall -Wextra -Werror -fno-omit-frame-pointer -fsanitize=address,undefined \
    -fno-sanitize-recover=all -Icore tests/regions.cpp -o out/host/sanitize-regions
python3 - <<'PY' | ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 out/host/sanitize-regions >out/host/sanitize-regions.txt
import json
for weight,w,h,n,*rects in json.load(open('tests/frame-trace.json'))['cases']:
    print(w,h,n,8192,*rects)
print(2147483647,2147483647,2,2147483647,-2147483648,0,2147483647,2147483647,1,0,3,4)
PY
test "$(wc -l <out/host/sanitize-regions.txt)" = 199

for test in native_surface native_media native_graphics; do
    g++ -std=c++17 -O1 -g1 -Wall -Wextra -Werror -fno-omit-frame-pointer \
        -fsanitize=address,undefined -fno-sanitize-recover=all -pthread -fno-pie -no-pie \
        -Icore "tests/$test.cpp" -o "out/host/$test-asan"
    ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 "out/host/$test-asan" >"out/host/$test-asan.log" 2>&1 \
        || { cat "out/host/$test-asan.log"; exit 1; }
    cat "out/host/$test-asan.log"
done

# Keep the baseline object independent of AVX. A machine without AVX2 can
# still link the wide object, and will skip it at run time.
flags=(-std=c++17 -O1 -g1 -Wall -Wextra -Werror -fno-omit-frame-pointer
    -fsanitize=address,undefined -fno-sanitize-recover=all -fno-pie -no-pie -Icore)
extra=(-DVNR_EXPECT_NARROW)
if [[ $(uname -m) == x86_64 ]]; then
    g++ "${flags[@]}" -mavx2 -c core/vn_pixels_avx2.cpp -o out/host/avx2.o
    extra=(-DVNR_WIDE_OBJECT out/host/avx2.o)
fi
g++ "${flags[@]}" core/vn_pixels.cpp tests/native_dispatch.cpp "${extra[@]}" -o out/host/dispatch-asan
ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 out/host/dispatch-asan
