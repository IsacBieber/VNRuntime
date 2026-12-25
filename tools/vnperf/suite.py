"""Aggregate independent replay processes without losing the scene boundaries.

Only group samples measured on a shared protocol. The last arm is the
candidate. Group the same ordinal within each route before taking medians.
"""

from math import isfinite
from statistics import median

from .metrics import BUDGETS, match, paired


def _nonnegative(value):
    return type(value) in (int, float) and isfinite(value) and value >= 0


def observe(run, *, startup="start"):
    """Summarize one fresh process. Never infer an active budget from an all-step P95."""
    if run["proof"] or run["audit"] or not run["visits"]:
        raise ValueError("Expected a timed application run")
    actions = run["visits"]
    rows = run["rows"]
    columns = run["columns"]
    if not rows or not columns or columns[0] != "us" or len(set(columns)) != len(columns):
        raise ValueError("Unrecognized timing fields")
    index = columns.index("active")
    if any(
        len(row) != len(columns) or type(row[0]) is not int or row[0] < 0 or row[index] not in (0, 1)
        for row in rows
    ):
        raise ValueError("Invalid update duration or activity")
    positions = [v["begin"] for v in actions]
    if (
        any(type(v) is not int for v in positions)
        or positions[0] != 0
        or any(a >= b for a, b in zip(positions, positions[1:]))
        or positions[-1] >= len(rows)
    ):
        raise ValueError("Invalid action boundaries")
    start = 0
    if startup is not None:
        start = next((e["begin"] for e in actions if e["group"] != startup), None)
        if not start or any(e["group"] == startup and e["begin"] >= start for e in actions):
            raise ValueError("Unexpected startup sequence")
    if not all(_nonnegative(e["peakKiB"]) for e in actions) or not all(
        _nonnegative(run["process"][k]) for k in ("ru_utime", "ru_stime")
    ):
        raise ValueError("Invalid memory or CPU counters")
    active = [row[0] for row in rows[start:] if row[index]]
    if not active:
        raise ValueError("Missing active updates")
    return {
        "seconds": sum(row[0] for row in rows) / 1e6,
        "peakMiB": max(e["peakKiB"] for e in actions) / 1024,
        "over100": sum(row[0] > 100000 for row in rows[start:]),
        "cpu": run["process"]["ru_utime"] + run["process"]["ru_stime"],
        "active": len(active),
        "late": {str(hz): sum(t * hz > 1_000_000 for t in active) for hz in BUDGETS},
    }


def _check_values(x):
    if (
        type(x["over100"]) is not int
        or x["over100"] < 0
        or any(not _nonnegative(x[k]) for k in ("seconds", "cpu", "peakMiB"))
    ):
        raise ValueError("Invalid time, memory or long update count")


def _arms(measurements, pairs, arms):
    keys = tuple(arms)
    if (
        not measurements
        or type(pairs) is not int
        or pairs <= 0
        or len(keys) < 2
        or len(keys) != len(set(keys))
    ):
        raise ValueError("Empty study or duplicate programs")
    for measurement in measurements.values():
        if set(measurement) != set(keys) or any(len(measurement[k]) != pairs for k in keys):
            raise ValueError("Incomplete block")
    return keys


def block(runs):
    """Combine routes by counting steps. Do not average five percentages or add RSS peaks."""
    samples = list(runs)
    if not samples or any(type(x["active"]) is not int or x["active"] <= 0 for x in samples):
        raise ValueError("Missing route counts")
    count = sum(x["active"] for x in samples)
    for sample in samples:
        _check_values(sample)
        if set(sample["late"]) != {str(hz) for hz in BUDGETS} or any(
            type(n) is not int for n in sample["late"].values()
        ):
            raise ValueError("Missing budget or noninteger count")
        values = [sample["late"][str(hz)] for hz in BUDGETS]
        if sorted(values) != values or values[0] < 0 or values[-1] > sample["active"]:
            raise ValueError("Impossible number of slow steps")
    late = {str(hz): sum(x["late"][str(hz)] for x in samples) for hz in BUDGETS}
    return {
        "seconds": round(sum(x["seconds"] for x in samples), 3),
        "cpu": round(sum(x["cpu"] for x in samples), 3),
        "peakMiB": round(max(x["peakMiB"] for x in samples), 3),
        "over100": sum(x["over100"] for x in samples),
        "active": count,
        "late": late,
        "rates": {k: 100 * n / count for k, n in late.items()},
    }


def study(measurements, pairs, arms="abc"):
    """Combine the same ordinal sample from each route, then take medians across blocks."""
    arms = _arms(measurements, pairs, arms)
    groups = {}
    for arm in arms:
        groups[arm] = [block(route[arm][i] for route in measurements.values()) for i in range(pairs)]

    def compare(hz):
        values = {k: [x["rates"][hz] for x in series] for k, series in groups.items()}
        return {
            "median": {k: round(median(v), 5) for k, v in values.items()},
            "runs": {k: [round(v, 5) for v in times] for k, times in values.items()},
            "pairs": {k: paired(list(zip(values[k], values[arms[-1]], strict=True))) for k in arms[:-1]},
        }

    return {
        "steps": {k: [x["active"] for x in series] for k, series in groups.items()},
        "late": {k: [x["late"] for x in series] for k, series in groups.items()},
        "rates": {str(hz): compare(str(hz)) for hz in BUDGETS},
    }


def totals(measurements, pairs, arms="abc"):
    arms = _arms(measurements, pairs, arms)
    for sample in measurements.values():
        for arm in arms:
            for observation in sample[arm]:
                _check_values(observation)
    # One block contains one reading per arm per route. Startup and the common
    # visits occur once for each route. This is not a player-weighted average.
    result = {}
    for name in ("seconds", "peakMiB", "over100", "cpu"):
        reduce = max if name == "peakMiB" else sum
        runs = {
            arm: [reduce(samples[arm][i][name] for samples in measurements.values()) for i in range(pairs)]
            for arm in arms
        }
        result[name] = {
            "median": {k: round(median(v), 3) for k, v in runs.items()},
            "pairs": {k: paired(list(zip(runs[k], runs[arms[-1]], strict=True))) for k in arms[:-1]},
            "runs": {k: [round(x, 3) for x in v] for k, v in runs.items()},
        }
    return result


def scan_reference(series, modes):
    """Group the historical controls by run, before rounding or taking medians.

    Never construct a synthetic control from different clocks, binary builds,
    live fallbacks or client-specific proof caches. Missing controls leave the
    scan as a plain observation. Only the current candidate was replayed here.
    """
    required = tuple(modes)
    if (
        not required
        or len(required) != len(set(required))
        or len(series) != len(required)
        or {c["mode"] for c in series} != set(required)
        or any(
            c.get("proofSource") != "archive"
            or not c.get("controls")
            or c.get("order")
            or not c.get("proofDate")
            for c in series
        )
    ):
        return None
    first = series[0]
    n = len(first["controls"])
    if n < 2 or any(
        c["proofDate"] != first["proofDate"]
        or c["ids"] != first["ids"]
        or c["binaries"] != first["binaries"]
        or c["samples"] != [n, 1]
        or len(c["controls"]) != n
        for c in series
    ):
        return None
    groups = [block(route["controls"][i] for route in series) for i in range(n)]
    return dict(
        n=n,
        date=first["proofDate"],
        values={k: median(row[k] for row in groups) for k in ("seconds", "cpu", "peakMiB", "over100")},
        rates={str(hz): median(row["rates"][str(hz)] for row in groups) for hz in BUDGETS},
        steps=[row["active"] for row in groups],
        late={str(hz): [row["late"][str(hz)] for row in groups] for hz in BUDGETS},
    )


def compare_routes(routes, modes, *, startup="start"):
    """Validate all declared paired replays, then aggregate the same work.

    Each route is (before_runs, after_runs, independent_proof, order).
    Different routes can pin different CPU sets, but equivalent samples
    within a route must have identical host, clock, event and image evidence.
    """
    required = tuple(modes)
    if not required or len(required) != len(set(required)) or set(routes) != set(required):
        raise ValueError("Expected exactly the declared routes")
    cases = {}
    values = {}
    identity = None
    for mode in required:
        before, after, proof, order = routes[mode]
        if not before or not after or not order or before[0]["mode"] != mode:
            raise ValueError("Expected fresh ordered pairs for each route")
        row = match(before, after, proof, order)
        tag = (row["ids"], row["binaries"], row["samples"])
        if identity is not None and tag != identity:
            raise ValueError("Programs, builds or repetition counts differ between routes")
        identity = tag
        cases[mode] = row
        values[mode] = {
            name: [observe(run, startup=startup) for run in runs]
            for name, runs in (("before", before), ("after", after))
        }
    n = identity[2][0]
    arms = ("before", "after")
    return dict(cases=cases, totals=totals(values, n, arms), activity=study(values, n, arms))
