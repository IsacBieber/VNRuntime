"""Summarize already paired timing/counter samples. No player or device access.

Read the numeric-only vnperf-pairs/v1 format or tests/bgi-bench.mjs --json.
A and B always denote baseline and candidate, including when B ran first.
No scene totals or score across unrelated measurements are computed.
"""
import argparse
import json
import math
import re
import sys
from pathlib import Path
from statistics import median

if __package__:
    from .metrics import paired
else:
    from metrics import paired


def require(valid, error):
    if not valid:
        raise ValueError(error)


def unique(items):
    obj = dict(items)
    require(len(obj) == len(items), "Repeated JSON key")
    return obj


def valid_number(x):
    return type(x) in (int, float) and 0 <= x <= 1e18 and (x == 0 or x >= 1e-18)


def bgi(data):
    """Keep cases distinct. Check all ordinals and workloads against the actual benchmark."""
    require(data["mode"] == "benchmark" and data["validation"]["everyTimedResultChecked"] is True,
            "Expected verified, timed synthetic BGI results")
    n, batch = data["settings"]["pairs"], data["settings"]["batch"]
    require(type(n) is int and 2 <= n <= 30 and n % 2 == 0 and
            type(batch) is int and 1 <= batch <= 4096, "Bad benchmark settings")
    modules = data["modules"]
    for name in ("Asha256", "Bsha256"):
        require(re.fullmatch("[0-9a-f]{64}", modules[name]), "Bad module id")
    same = modules["Asha256"] == modules["Bsha256"]
    require(modules["sameSource"] is same, "Contradictory module ids")
    cases = data["cases"]
    require(type(cases) is list and 0 < len(cases) <= 24 and len(data["raw"]) == n * len(cases),
            "Incomplete BGI series")
    warnings = []
    if same:
        warnings.append("Identical modules. Treat this as a noise check.")
    groups = {}
    short = 0
    for k, case in enumerate(cases):
        key = case["case"]
        require(key not in groups, "Duplicate BGI case")
        samples = []
        instructions = None
        for i in range(n):
            r = data["raw"][k * n + i]
            order = "AB" if (k + i) % 2 == 0 else "BA"
            require(r["case"] == key and type(r["pair"]) is int and r["pair"] == i
                    and r["order"] == order, "Unexpected pair index, case or order")
            steps = r["instructionsPerCall"]
            require(type(steps) is int and steps > 0 and (i == 0 or steps == instructions)
                    and type(r["calls"]) is int and r["calls"] == batch
                    and type(r["instructionsPerSide"]) is int and r["instructionsPerSide"] == batch * steps,
                    "Instruction count or batch changed")
            instructions = steps
            a, b = r["Ams"], r["Bms"]
            require(valid_number(a) and valid_number(b) and min(a, b) > 0
                    and math.isclose(a / b, r["ratioAoverB"], rel_tol=1e-12), "Invalid BGI timing")
            short += min(a, b) < 1
            samples.append([a, b, order])
        groups[key] = dict(unit="ms", samples=samples)
    if short:
        warnings.append(f"{short} pairs include sub-millisecond batches. Increase --batch before comparing.")
    return groups, warnings


def measure(row):
    require(type(row) is dict and set(row) == {"unit", "samples"} and
            row["unit"] in ("ms", "s", "MiB", "count"), "Expected samples and a supported unit")
    samples = row["samples"]
    require(type(samples) is list and 1 <= len(samples) <= 1024, "Expected 1 to 1024 pairs")
    by_order = {"AB": [], "BA": []}
    pairs = []
    for values in samples:
        require(type(values) is list and len(values) in (2, 3)
                and valid_number(values[0]) and valid_number(values[1]), "Invalid sample")
        a, b = values[:2]
        pairs.append((a, b))
        if len(values) == 3:
            require(values[2] in by_order, "Expected AB or BA")
            by_order[values[2]].append((a, b))
    require(sum(map(len, by_order.values())) in (0, len(pairs)), "Incomplete order information")
    delta = paired(pairs)
    split = {}
    for label, subset in by_order.items():
        if subset:
            result = paired(subset)
            split[label] = dict(pairs=len(subset), valid=result["n"] if result else 0,
                                change=result["median"] if result else None)
    changes = [r["change"] for r in split.values() if r["change"] is not None]
    return dict(unit=row["unit"], pairs=len(pairs), baseline=median(a for a, _ in pairs),
                candidate=median(b for _, b in pairs), reduction=delta, order=split,
                oppositeSigns=len(changes) == 2 and min(changes) < 0 < max(changes))


def analyze(data):
    if data["schema"] == "synthetic-bgi-bench/v1":
        groups, warnings = bgi(data)
    else:
        require(data["schema"] == "vnperf-pairs/v1" and set(data) == {"schema", "groups"},
                "Unknown measurement format")
        groups, warnings = data["groups"], []
    require(type(groups) is dict and 1 <= len(groups) <= 256, "Expected 1 to 256 named groups")
    result = {}
    for name, group in groups.items():
        require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_./-]{0,95}", name), "Bad measurement name")
        result[name] = measure(group)
    return dict(warnings=warnings, groups=result)


def percent(x):
    return "-" if x is None else f"{x:+.2f}%"


def table(report):
    for warning in report["warnings"]:
        yield warning
    yield "group\tunit\tA\tB\tvalid/pairs\treduction\t95% resample\tAB\tBA\torder"
    for key, row in report["groups"].items():
        delta = row["reduction"] or {}
        ci = delta.get("interval")
        split = row["order"]
        order = "-" if not split else "opposite" if row["oppositeSigns"] else (
            "one-sided" if len(split) == 1 else "both")
        yield "\t".join([key, row["unit"], f'{row["baseline"]:.6g}', f'{row["candidate"]:.6g}',
                         f'{delta.get("n", 0)}/{row["pairs"]}', percent(delta.get("median")),
                         "..".join(map(percent, ci)) if ci else "-",
                         *(percent(split.get(k, {}).get("change")) for k in ("AB", "BA")), order])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", help="JSON file or - for stdin")
    cli.add_argument("--json", action="store_true", help="show every reduction as JSON")
    args = cli.parse_args()
    try:
        raw = sys.stdin.buffer.read() if args.source == "-" else Path(args.source).read_bytes()
        report = analyze(json.loads(raw, object_pairs_hook=unique))
    except (OSError, ValueError, KeyError, IndexError, TypeError, OverflowError, RecursionError) as exc:
        cli.error(f"Invalid paired input: {exc}")
    print(json.dumps(report, indent=2, allow_nan=False) if args.json else "\n".join(table(report)))


if __name__ == "__main__":
    main()
