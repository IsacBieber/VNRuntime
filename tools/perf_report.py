"""Recompute the paired measurements, then write a portable local report."""

import argparse
import json
import re
from pathlib import Path
from statistics import median
from engine_compare import aggregate


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def audit(folder, rows, pairs, passes):
    extra = {}
    for name, table in rows.items():
        if not re.fullmatch(r"[a-z0-9_]+", name):
            raise ValueError("Invalid test name")
        record = read(folder / (name + ".json"))
        assert record["pairs"] == pairs and record["passes"] == passes
        assert table == record["summary"] and table.keys() == record["outputs"].keys()
        batches = record["batches_ns"]
        assert len(batches) == pairs
        assert all(
            len(pair) == 2
            and all(
                set(measures) == set(table)
                and all(
                    len(v) == passes and all(isinstance(x, int) and x > 0 for x in v)
                    for v in measures.values()
                )
                for measures in pair
            )
            for pair in batches
        )
        assert all(aggregate(batches, key) == table[key] for key in table)
        extra[name] = {"sizes": {key: v[0] for key, v in record["outputs"].items()}}
        if name.startswith("engine_scene_"):
            extra[name]["points"] = [
                [median(batch["scene64"]) / 1e6 for batch in pair] for pair in batches
            ]
    return extra


def report(folder):
    if not __debug__:
        raise ValueError("Run without -O to enable result checks")
    data = read(folder / "summary.json")
    rows, pairs, passes = data["summary"], data["pairs"], data["passes"]
    if not (
        pairs > 0
        and passes > 0
        and {"sse2", "avx2"} <= set(data["isas"])
        and "cross" in data
        and "memory" in data
    ):
        raise ValueError("This report needs the Windows x86-64 suite with --x86, --avx2 and --previous")
    extra = audit(folder, rows, pairs, passes)
    for mode in data["memory"].values():
        assert mode["median_growth_bytes"] == [
            median(row[-1] - row[0] for row in group) for group in mode["private_bytes"]
        ]
    assert data["sse2"]["frames"] == data["avx2"]["frames"] and len(data["avx2"]["frames"]) == 64
    summary = {
        k: data[k]
        for k in (
            "summary",
            "pairs",
            "passes",
            "cpu",
            "compiler",
            "node",
            "memory",
            "staging",
            "cross",
            "wasm_bytes",
            "sceneDispatch",
        )
    }
    summary["extra"] = extra
    summary["sceneWork"] = [int(n) for n in data["avx2"]["frames"][-1].split()[2:4]]
    summary["pixelChecks"] = int(data["avx2"]["pixels"].split()[1])
    linux = folder / "linux"
    if (linux / "verified.json").is_file():
        verified = read(linux / "verified.json")
        assert verified["contract"] == data["contract"][1]
        assert all(verified[isa] == data[isa]["frames"] for isa in verified["isas"])
        tests = ["engine_scene_" + i for i in reversed(verified["isas"])] + ["tjs_speed"]
        records = {k: read(linux / (k + ".json")) for k in tests}
        for key, case in records.items():
            assert case["outputs"] == read(folder / (key + ".json"))["outputs"]
        lp = records["tjs_speed"]["pairs"]
        ls = records["tjs_speed"]["passes"]
        lrows = {k: rec["summary"] for k, rec in records.items()}
        summary["linux"] = dict(summary=lrows, extra=audit(linux, lrows, lp, ls), pairs=lp, passes=ls)
        print(f"Cross-checked Linux traces and {len(tests)} groups with {lp} x {ls} samples per binary")
    template = Path(__file__).with_name("perf.html").read_text(encoding="utf-8")
    payload = json.dumps(summary, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    assert template.count("@@MEASUREMENTS@@") == 1
    (folder / "index.html").write_bytes(template.replace("@@MEASUREMENTS@@", payload).encode("utf-8"))
    print(
        f"Checked {sum(len(group) for group in rows.values())} cases of {pairs} pairs x {passes} samples per binary"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    report(parser.parse_args().folder)
