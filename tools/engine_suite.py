"""Build and compare two independent consumers of the VNRuntime SDK.

Requires an existing, trusted Kirikiri Z checkout. The optional --previous
folder contains the previous core, JS modules and out/vn.wasm. Timing samples
are kept verbatim. Diagnostic and equivalence checks run before timing.
"""

import argparse
import hashlib
import json
import os
import platform
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

from engine_compare import compare, WebBuild
from stage_tjs import stage, CHECKED, UNITS

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"


def run(*args, capture=True, timeout=240):
    proc = subprocess.run(
        list(map(str, args)),
        cwd=ROOT,
        check=True,
        stdout=subprocess.PIPE if capture else None,
        timeout=timeout,
    )
    if capture:
        return proc.stdout.decode("utf-8").replace("\r\n", "\n").strip()


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def save(file, val):
    file.write_text(json.dumps(val, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def source_check(core, parent):
    src = core / "common/tjs2"
    original = {n: sha(src / n) for n in CHECKED}
    with tempfile.TemporaryDirectory(dir=parent, prefix="tjs-check-") as tmp:
        d = Path(tmp)
        stock = d / "input"
        stock.mkdir()
        for n in CHECKED:
            raw = (src / n).read_text(encoding="utf-8-sig")
            (stock / n).write_bytes(b"\xef\xbb\xbf" + raw.replace("\n", "\r\n").encode())
        assert stage(stock, d / "auto", "AUTO")
        assert stage(src, d / "opt", "ON")
        assert not stage(stock, d / "off", "OFF") and not (d / "off").exists()
        assert sorted(p.name for p in (d / "opt").iterdir()) == sorted(UNITS)
        staged = {n: sha(d / "opt" / n) for n in UNITS}
        assert staged == {n: sha(d / "auto" / n) for n in UNITS}
        (stock / "tjsVariant.h").write_text("// deliberately different test fixture\n", encoding="utf-8")
        assert not stage(stock, d / "fallback", "AUTO") and not (d / "fallback").exists()
        try:
            stage(stock, d / "strict", "ON")
        except RuntimeError as e:
            assert "tjsVariant.h" in str(e)
        else:
            raise AssertionError("unknown source was accepted")
        assert not (d / "strict").exists()
        try:
            stage(stock, stock, "ON")
        except ValueError:
            pass
        else:
            raise AssertionError("in-place staging was accepted")
    return {
        "inputs": original,
        "staged": staged,
        "bomCRLF": True,
        "fallback": True,
        "strict": True,
        "inPlaceRefused": True,
    }


def binary(base, name):
    return base / (name + (".exe" if WINDOWS else ""))


def build(args, modes, isas):
    for mode, folder in modes.items():
        run(
            "cmake",
            "-S",
            "tests/engine",
            "-B",
            folder,
            "-G",
            "Ninja",
            "-DCMAKE_BUILD_TYPE=Release",
            "-DCMAKE_CXX_FLAGS_RELEASE=-O2 -DNDEBUG",
            f"-DKRKR_CORE={args.core}",
            f"-DPython3_EXECUTABLE={sys.executable}",
            f"-DVN_TJS_OPTIMIZE={mode}",
            "-DVN_BLEND_ISAS=" + ";".join(isas),
            "-DVN_PREVIOUS=" + str(args.previous or ""),
            capture=False,
        )
        run("cmake", "--build", folder, f"-j{args.jobs}", timeout=1200, capture=False)
        run("ctest", "--test-dir", folder, "--output-on-failure", capture=False)


def measures(left, right):
    result = {}
    for key, flags in [("isolated", []), ("persistent", ["--persistent"])]:
        groups = [[], []]
        checks = None
        for r in range(6):
            for slot in (r % 2, 1 - r % 2):
                rows = run(binary((left, right)[slot], "tjs_memory"), *flags).splitlines()
                table = [list(map(int, row.split())) for row in rows]
                assert len(table) == 9
                values = [(n, value) for n, b, value in table]
                if checks is None:
                    checks = values
                assert values == checks
                groups[slot].append([b for n, b, value in table])
        result[key] = {
            "sequence": checks,
            "private_bytes": groups,
            "median_growth_bytes": [
                statistics.median(seq[-1] - seq[0] for seq in group) for group in groups
            ],
        }
    return result


def suite(args):
    assert __debug__
    isas = ["sse2"] if args.x86 else []
    if args.avx2:
        isas.append("avx2")
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    evidence = out / "results"
    evidence.mkdir(exist_ok=True)
    left = out / "OFF"
    right = out / "ON"
    control = source_check(args.core, out)
    sources = {
        f.relative_to(ROOT).as_posix(): sha(f)
        for folder in ["core", "lib", "native", "tests", "tools"]
        for f in sorted((ROOT / folder).rglob("*"))
        if f.is_file()
        and (
            f.suffix in {".cpp", ".inc", ".h", ".cmake"}
            or f.name
            in {
                "CMakeLists.txt",
                "web_speed.mjs",
                "engine_suite.py",
                "blend_reference.py",
                "stage_tjs.py",
                "engine_compare.py",
                "core_compat.mjs",
                "ir.mjs",
                "spec.mjs",
                "machine.mjs",
            }
        )
    }
    sources["out/vn.wasm"] = sha(ROOT / "out/vn.wasm")
    info = {
        "tjs": control,
        "sourceFiles": sources,
        "os": platform.platform(),
        "processor": platform.processor(),
        "compiler": run("g++", "--version").splitlines()[0],
        "node": run("node", "--version"),
        "cmake": run("cmake", "--version").splitlines()[0],
        "isas": isas,
        "flags": {"tjs": "-O2 -DNDEBUG", "core": "-O3 -DNDEBUG", "pixels": "-O3 -DNDEBUG -m{isa}"},
        "cpuOnly": True,
        "sceneDispatch": "VNRuntime::pixels",
    }
    if WINDOWS:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"
        ) as key:
            info["cpu"] = winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
    if args.previous:
        source = args.previous
        info["wasm_bytes"] = [(p / "out/vn.wasm").stat().st_size for p in (source, ROOT)]
        if (source / "sha256.json").is_file():
            for name, value in json.loads((source / "sha256.json").read_text()).items():
                p = (source / name).resolve()
                assert p.is_relative_to(source) and value == sha(p)
        info["cross"] = json.loads(
            run("node", "tests/core_compat.mjs", source / "out/vn.wasm", ROOT / "out/vn.wasm")
        )
    build(args, {"ON": right, "OFF": left}, isas)
    probes = ["tjs_speed"]
    reports = {}
    profiles = [run(binary(base, "tjs_contract")).splitlines() for base in (left, right)]
    assert profiles[0] == profiles[1][: len(profiles[0])] and profiles[1][len(profiles[0]) :] == [
        "callbacks 256",
        "finalizers 24",
    ]
    info["contract"] = profiles
    if args.previous:
        probes += ["core_speed", "surface_speed"]
        info["staging"] = [run(binary(base, "surface_speed"), 0).splitlines() for base in (left, right)]
    if WINDOWS:
        info["memory"] = measures(left, right)
        print(
            "Private growth after warm-up",
            {k: v["median_growth_bytes"] for k, v in info["memory"].items()},
        )
    for isa in isas:
        blend = "blend_speed_" + isa
        scene = "engine_scene_" + isa
        trace = [run(binary(base, scene), 0) for base in (left, right)]
        assert trace[0] == trace[1] and len(trace[0].splitlines()) == 64
        check = [run(binary(base, blend), 0) for base in (left, right)]
        assert check[0] == check[1] and "matched 18600376 pixels" in check[0]
        info[isa] = {
            "frames": trace[0].splitlines(),
            "pixels": check[0],
            "sources": json.loads((right / isa / "sources.json").read_text()),
        }
        assert info[isa]["sources"] == json.loads((left / isa / "sources.json").read_text())
        probes += [blend, scene]
    src = args.core / "common/tjs2"
    assert control["inputs"] == {n: sha(src / n) for n in CHECKED}
    for probe in probes:
        print("\n" + probe, flush=True)
        reports[probe] = compare(binary(left, probe), binary(right, probe), args.runs, args.passes)
        save(evidence / (probe + ".json"), reports[probe])
    if args.previous:
        print("\nweb_speed", flush=True)
        reports["web_speed"] = compare(
            WebBuild(args.previous, args.previous / "out/vn.wasm"),
            WebBuild(ROOT, ROOT / "out/vn.wasm"),
            args.runs,
            args.passes,
        )
        save(evidence / "web_speed.json", reports["web_speed"])
    assert all(sha(ROOT / k) == v for k, v in sources.items())
    info["pairs"] = args.runs
    info["passes"] = args.passes
    info["summary"] = {name: report["summary"] for name, report in reports.items()}
    save(evidence / "summary.json", info)
    print("Comparison data", evidence)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", required=True, type=Path, help="Kirikiri Z src/core directory")
    parser.add_argument("--previous", type=Path, help="Trusted previous source and Wasm directory")
    parser.add_argument("--out", type=Path, default=ROOT / "out/comparison")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--runs", type=int, default=16)
    parser.add_argument("--passes", type=int, default=7)
    parser.add_argument("--x86", action="store_true", help="Run SSE2 on a supported x86-64 host")
    parser.add_argument("--avx2", action="store_true", help="Also run AVX2 on a supported host")
    args = parser.parse_args()
    if not __debug__ or args.jobs < 1 or args.runs <= 0 or args.runs % 2 or not 1 <= args.passes <= 200:
        parser.error("Use normal Python, positive jobs, positive even runs and passes from 1 to 200")
    args.core = args.core.resolve(strict=True)
    if args.previous:
        args.previous = args.previous.resolve(strict=True)
    args.out = args.out.resolve()
    suite(args)
