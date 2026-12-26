"""Create a self-contained BGI host extension from first-party files only."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "core/host.cmake", "core/vn_tone.h", "core/tone_wasm.cpp",
    "lib/bgi-blocks.mjs", "lib/bgi.mjs", "lib/spec.mjs", "lib/ir.mjs",
    "web/tone.mjs", "web/precheck.mjs", "tests/precheck.mjs", "out/tone.wasm", "tools/tone.py", "tests/tone.cpp",
    "lib/utf8.mjs", "tests/utf8.mjs",
    "lib/reference-depth.mjs", "tests/reference-depth.mjs",
    "web/layers.mjs", "tests/layers.mjs",
    "tests/bgi-blocks.mjs", "tests/bgi-blocks-oracle.mjs", "tests/bgi-bench.mjs", "tests/tone.mjs"
)


def assemble(out):
    files = {name: (ROOT / name).read_bytes() for name in FILES}
    files["README.md"] = (ROOT / "docs/BGI_HOST.md").read_bytes()
    checks = {name: sha256(data).hexdigest() for name, data in sorted(files.items())}
    files["FILES.json"] = (json.dumps(checks, indent=2) + "\n").encode("utf-8")
    out = Path(out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent, prefix="host-test-") as tmp:
        temp = Path(tmp) / "host.zip"
        with ZipFile(temp, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
            for name, data in sorted(files.items()):
                entry = ZipInfo(name, (2026,12,26,0,0,0))
                entry.compress_type = ZIP_DEFLATED
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, data)
        check = Path(tmp) / "check"
        with ZipFile(temp) as archive:
            if archive.testzip() or sorted(archive.namelist()) != sorted(files):
                raise RuntimeError("Extension archive mismatch")
            archive.extractall(check)
        for key, expected in checks.items():
            if sha256((check / key).read_bytes()).hexdigest() != expected:
                raise RuntimeError("Digest mismatch: " + key)
        for test in ("bgi-blocks", "tone", "precheck", "utf8", "reference-depth", "layers"):
            subprocess.run(["node", "tests/" + test + ".mjs"], cwd=check, check=True)
        subprocess.run(["node", "tests/bgi-bench.mjs", "--self-test"], cwd=check, check=True)
        if out.exists() and out.read_bytes() != temp.read_bytes():
            raise FileExistsError("Choose a fresh output path: " + str(out))
        if not out.exists():
            with out.open("xb") as dest:
                dest.write(temp.read_bytes())
    print(out.name, len(files), "entries", out.stat().st_size, sha256(out.read_bytes()).hexdigest())


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("--out", type=Path, default=ROOT / "out/VNRuntime-BGI-host.zip")
    assemble(cli.parse_args().out)
