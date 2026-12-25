"""Stage the local Kirikiri Z HDA loop in a private comparison directory.

Keep the original loop, entry point and functor, without pulling in unrelated
image filters or the window/renderer initialization and function-pointer table.
"""

import argparse
import hashlib
import json
from pathlib import Path


def emit(core, variant, output):
    gl = core / "common/visual/gl"
    path = gl / ("blend_function_" + variant + ".cpp")
    source = path.read_text("utf-8-sig")
    start = source.index("static inline void blend_func_" + variant + "( tjs_uint32")
    begin = source.rindex("template<typename functor>", 0, start)
    end = source.index("\n}", source.index("static void copy_func_" + variant + "(", start)) + 2
    entry = "TVPAlphaBlend_HDA_" + variant + "_c"
    fn = source.index("static void " + entry + "(")
    finish = source.index("\n}", fn) + 2
    prologue = source[: source.index('extern "C" {')]
    if "copy_func_" + variant + "<" + variant + "_alpha_blend_hda_functor>" not in source[fn:finish]:
        raise ValueError("unsupported blend loop")
    output.mkdir(exist_ok=True, parents=True)
    header = (
        prologue + source[begin:end] + "\n" + source[fn:finish] + "\n#define KRKR_HDA " + entry + "\n"
    )
    result = output / "krkr_hda.inc"
    result.write_text(header, encoding="utf-8", newline="\n")
    files = [path, gl / ("blend_functor_" + variant + ".h"), result]
    checksums = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    (output / "sources.json").write_text(json.dumps(checksums, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("core", type=Path)
    ap.add_argument("isa", choices=["sse2", "avx2"])
    ap.add_argument("directory", type=Path)
    args = ap.parse_args()
    emit(args.core, args.isa, args.directory)
