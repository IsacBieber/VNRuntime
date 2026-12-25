#!/usr/bin/env bash
set -euo pipefail
root=$(pwd)
# Linux/WSL, from the SDK root. Pass the path to the upstream src/core.
C="$(realpath -- "${1:?Pass Kirikiri Z src/core}")/common"
O=$(mktemp -d -t vnrt-tjs.XXXXXXXXXX)
trap 'if [[ -d "$O" && "$O" == /*/vnrt-tjs.?????????? ]]; then rm -rf -- "$O"; fi' EXIT
python3 -B tools/stage_tjs.py "$C/tjs2" "$O/stage" ON
options=(-DVNR_TJS_SCOPE -std=c++20 -I"$C/tjs2" -I"$C/base" -I"$C/utils" -I"$C/environ" -I"$root/native" -include "$root/native/tjs_port.h" -DTJS_NO_REGEXP -DUNICODE -D_UNICODE -D__GENERIC__ -D__CODEGUARD__ -DTJS_JP_LOCALIZED -fno-omit-frame-pointer -fsanitize=address -g1 -O1 -fno-pie -no-pie -Wno-deprecated-declarations)
list=()
workers=()
function build_one {
    local f=$1 n=$2
    local extra=()
    if [ "$n" = "CharacterSet.cpp" ]; then extra=(-I"$C/msg"); fi
    g++ "${options[@]}" "${extra[@]}" -c "$f" -o "$O/$n.o"
}
for file in "$C"/tjs2/*.cpp "$C/base/CharacterSet.cpp" "$C/utils/uni_cp932.cpp" "$C/utils/cp932_uni.cpp" native/tjs_alloc.cpp; do
    n=$(basename "$file")
    if [ -f "$O/stage/$n" ]; then file="$O/stage/$n"; fi
    list+=("$O/$n.o")
    build_one "$file" "$n" &
    workers+=("$!")
    if (( ${#workers[@]} == 4 )); then
        for pid in "${workers[@]}"; do wait "$pid"; done
        workers=()
    fi
done
for pid in "${workers[@]}"; do wait "$pid"; done
ar rcs "$O/libvntjs.a" "${list[@]}"
for example in tjs_speed tjs_contract; do
    g++ "${options[@]}" "tests/$example.cpp" "$O/libvntjs.a" -o "$O/$example"
    ASAN_OPTIONS=halt_on_error=1:detect_leaks=1 "$O/$example" 1
done
