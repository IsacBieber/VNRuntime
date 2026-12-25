"""Compile the optional single-tile, import-free WebAssembly module."""
from argparse import ArgumentParser
from pathlib import Path
import os
import shutil
import subprocess


def build(compiler=None):
    compiler = compiler or os.getenv("VN_WASM_CXX")
    if not compiler and Path(__file__).with_name("paths.py").is_file():
        from paths import CLANG
        if CLANG.is_file():
            compiler = CLANG
    compiler = compiler or shutil.which("clang++")
    if not compiler:
        raise SystemExit("Provide a Clang with wasm32 support using --clang.")
    root = Path(__file__).resolve().parents[1]
    out = root / "out"
    out.mkdir(exist_ok=True)
    subprocess.run([
        compiler, "--target=wasm32-unknown-unknown", "-O3", "-std=c++17", "-nostdlib", "-ffreestanding",
        "-fno-exceptions", "-fno-rtti", "-msimd128", "-Wall", "-Wextra", "-Werror",
        "-Wl,--no-entry,--export-memory,--strip-all,--initial-memory=262144,--max-memory=262144",
        "-Wl,--export=vn_tone_buffer,--export=vn_tone_capacity,--export=vn_tone",
        "core/tone_wasm.cpp", "-o", out / "tone.wasm"
    ], cwd=root, check=True)


if __name__ == "__main__":
    args = ArgumentParser(description=__doc__)
    args.add_argument("--clang", help="Path to clang++ with the wasm32 target and wasm-ld")
    build(args.parse_args().clang)
