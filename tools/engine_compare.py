"""Paired, order-balanced microbenchmarks with per-case result verification."""

import argparse
import hashlib
import json
import math
import platform
import random
import statistics as stats
import subprocess
from collections import defaultdict
from pathlib import Path


class WebBuild:
    def __init__(self, root, wasm):
        self.root = Path(root).resolve()
        self.wasm = Path(wasm).resolve()

    def command(self):
        test = Path(__file__).resolve().parents[1] / "tests" / "web_speed.mjs"
        return ["node", str(test), str(self.root), str(self.wasm)]

    def read_bytes(self):
        paths = [self.wasm] + [self.root / "lib" / name for name in ("ir.mjs", "machine.mjs", "spec.mjs")]
        return b"".join(hashlib.sha256(p.read_bytes()).digest() for p in paths)


def sample(binary, passes):
    args = binary.command() if isinstance(binary, WebBuild) else [str(binary.resolve())]
    run = subprocess.run([*args, str(passes)], text=True, capture_output=True, timeout=150)
    if run.returncode:
        raise RuntimeError(f"{binary}: {run.returncode}\n{run.stdout}\n{run.stderr}")
    timing = defaultdict(list)
    results = {}
    for line in run.stdout.splitlines():
        name, size, value, ns = line.split()
        result = (int(size), value)
        if results.setdefault(name, result) != result or int(ns) <= 0:
            raise ValueError(line)
        timing[name].append(int(ns))
    if not results or any(len(v) != passes for v in timing.values()):
        raise ValueError(f"Missing samples from {binary}")
    return results, timing


def quantile(values, q):
    return sorted(values)[math.ceil(len(values) * q) - 1]


def aggregate(samples, name):
    blocks = [[batch[k][name] for batch in samples] for k in (0, 1)]
    a, b = [[x for row in group for x in row] for group in blocks]
    ratios = [stats.median(right) / stats.median(left) for left, right in zip(*blocks)]
    rng = random.Random(100)
    # Resample independent process pairs instead of treating repeated calls
    # within a process as independent observations.
    estimates = [stats.median(rng.choices(ratios, k=len(ratios))) for _ in range(4000)]
    return {
        "median_ns": [stats.median(items) for items in (a, b)],
        "p95_ns": [quantile(items, 0.95) for items in (a, b)],
        "paired_change_pct": round((stats.median(ratios) - 1) * 100, 2),
        "bootstrap_95_pct": [round(100 * (quantile(estimates, q) - 1), 2) for q in (0.025, 0.975)],
        "pairs_faster": sum(r < 1 for r in ratios),
    }


def compare(old, new, runs, passes):
    if runs <= 0 or runs % 2 or not 1 <= passes <= 200:
        raise ValueError("runs must be positive and even, passes must be in [1,200]")
    bins = [old, new]
    answers, batches = None, []
    for r in range(runs):
        batch = [None, None]
        for slot in (r % 2, 1 - r % 2):
            result, batch[slot] = sample(bins[slot], passes)
            if answers is not None and answers != result:
                raise ValueError(f"Output mismatch in pair {r + 1}: {answers} != {result}")
            answers = result
        batches.append(batch)
    report = {
        "os": platform.platform(),
        "processor": platform.processor(),
        "sha256": [hashlib.sha256(p.read_bytes()).hexdigest() for p in bins],
        "pairs": runs,
        "passes": passes,
        "outputs": answers,
        "summary": {case: aggregate(batches, case) for case in answers},
        "batches_ns": batches,
    }
    for name, row in report["summary"].items():
        before, after = row["median_ns"]
        print(
            f"{name:16} {before / 1e6:9.4f} -> {after / 1e6:9.4f} ms "
            f"{row['paired_change_pct']:+7.2f}% {row['bootstrap_95_pct']} "
            f"{row['pairs_faster']}/{runs}"
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--runs", type=int, default=16)
    parser.add_argument("--passes", type=int, default=7)
    args = parser.parse_args()
    result = compare(args.old, args.new, args.runs, args.passes)
    args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
