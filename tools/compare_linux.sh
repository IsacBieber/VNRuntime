#!/usr/bin/env bash
# Repeat the common API comparison with Linux GCC at -O3. No CMake or GUI.
# Run from the SDK root. The original source directory is never modified.
set -euo pipefail
K=$(realpath -- "${1:?Pass Kirikiri Z src/core}")
C="$K/common"
O=$(mktemp -d -t vnrt-compare.XXXXXXXXXX)
trap 'if [[ -d "$O" && "$O" == /*/vnrt-compare.?????????? ]]; then rm -rf -- "$O"; fi' EXIT
out=${2:-out/linux-check}
pairs=${3:-20}
passes=${4:-9}
mkdir -p "$out"
[[ $(uname -m) == x86_64 ]]
isas=(sse2)
if grep -qw avx2 /proc/cpuinfo; then isas+=(avx2); fi
python3 -B tools/stage_tjs.py "$C/tjs2" "$O/stage" ON
for isa in "${isas[@]}"; do
    python3 -B tools/blend_reference.py "$K" "$isa" "$O/$isa"
done

common=(-std=c++20 -O3 -DNDEBUG -Wno-deprecated-declarations
    -I"$C/tjs2" -I"$C/base" -I"$C/utils" -I"$C/environ" -Inative -Icore
    -DTJS_NO_REGEXP -DUNICODE -D_UNICODE -D__GENERIC__ -D__CODEGUARD__ -DTJS_JP_LOCALIZED)
# Compile all unchanged engine units just once. Both archives use the same
# object order, allocator and Unicode code, with four staged units on the right.
stock=()
candidate=()
workers=()
join_group() {
    local rc=0
    for pid in "${workers[@]}"; do wait "$pid" || rc=1; done
    workers=()
    return "$rc"
}
compile() {
    local more=()
    if [[ $1 == */CharacterSet.cpp ]]; then more=(-I"$C/msg"); fi
    g++ "${common[@]}" -include native/tjs_port.h "${more[@]}" -c "$1" -o "$2" &
    workers+=("$!")
    if (( ${#workers[@]} >= 4 )); then join_group; fi
}
for file in "$C"/tjs2/*.cpp native/tjs_alloc.cpp "$C/base/CharacterSet.cpp" "$C/utils/uni_cp932.cpp" "$C/utils/cp932_uni.cpp"; do
    name=$(basename "$file")
    compile "$file" "$O/$name.o"
    stock+=("$O/$name.o")
    if [[ -f "$O/stage/$name" ]]; then
        compile "$O/stage/$name" "$O/stage/$name.o"
        candidate+=("$O/stage/$name.o")
    else
        candidate+=("$O/$name.o")
    fi
done
join_group
ar rcs "$O/off.a" "${stock[@]}"
ar rcs "$O/on.a" "${candidate[@]}"
pixel=()
if (( ${#isas[@]} > 1 )); then
    g++ "${common[@]}" -mavx2 -fno-lto -c core/vn_pixels_avx2.cpp -o "$O/avx.o"
    pixel+=(-DVNR_WIDE_OBJECT "$O/avx.o")
fi
g++ "${common[@]}" -c core/vn_pixels.cpp "${pixel[@]:0:1}" -o "$O/base.o"
visual=(-I"$C/visual/gl" -I"$C/visual" -I"$C/visual/IA32" -I"$C/msg")
for mode in off on; do
    if [[ $mode == off ]]; then flags=(-DVN_COMPARE_UPSTREAM); objects=()
    else flags=(-DVNR_TJS_SCOPE); objects=("$O/base.o" "${pixel[@]:1}"); fi
    for probe in tjs_contract tjs_speed; do
        g++ "${common[@]}" "${flags[@]}" "tests/$probe.cpp" "$O/$mode.a" -o "$O/$mode-$probe"
    done
    "$O/$mode-tjs_contract" > "$O/$mode.contract"
    for isa in "${isas[@]}"; do
        g++ "${common[@]}" "${flags[@]}" "${visual[@]}" -I"$O/$isa" "-m$isa" "-DVN_SCENE_ISA=\"$isa\"" \
            tests/engine_scene.cpp "${objects[@]}" "$O/$mode.a" -o "$O/$mode-$isa"
        "$O/$mode-$isa" 0 > "$O/$mode.$isa"
    done
done
python3 -B - "$O" "$out" "${isas[@]}" <<'PY'
from pathlib import Path
import json, sys, subprocess
root,out=map(Path,sys.argv[1:3])
def lines(name):
    return (root/name).read_text().splitlines()
data={"compiler":subprocess.check_output(["g++","--version"],text=True).splitlines()[0],
      "flags":"-O3 -DNDEBUG","isas":sys.argv[3:],"contract":lines('on.contract')}
assert data["contract"]==lines("off.contract")+["callbacks 256","finalizers 24"]
for name in data["isas"]:
    data[name]=lines("on."+name)
    assert len(data[name])==64 and data[name]==lines("off."+name)
(out/"verified.json").write_text(json.dumps(data,indent=2)+"\n")
PY
for test in tjs_speed "${isas[@]}"; do
    tag="$test"
    if [[ $test != tjs_speed ]]; then tag="engine_scene_$test"; fi
    python3 -B tools/engine_compare.py "$O/off-$test" "$O/on-$test" "$out/$tag.json" --runs "$pairs" --passes "$passes"
done
