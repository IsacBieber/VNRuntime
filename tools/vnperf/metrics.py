"""Portable replay metrics. All input work intervals are integer microseconds.
Summaries use milliseconds, per-run medians and observed tail quantiles. No FPS
is inferred from a synthetic clock. One route is the independent sample.
"""

import random
from math import ceil
from statistics import median

BUDGETS = (30, 50, 60, 90, 120)


def quantile(seq, fraction):
    if not seq:
        return None
    a = sorted(seq)
    return a[max(0, ceil(len(a) * fraction) - 1)]


def ms(v):
    return None if v is None else round(v / 1000, 3)


def distribution(a):
    if not a:
        return dict(n=0, p50=None, p95=None, p99=None, worst=None)
    return dict(
        n=len(a),
        p50=ms(median(a)),
        p95=ms(quantile(a, 0.95)),
        p99=ms(quantile(a, 0.99)),
        worst=ms(max(a)),
    )


def limits(groups):
    # Never concatenate across processes or discontinuous slices.
    ans = {}
    for hz in BUDGETS:
        longest = over = total = 0
        for interval in groups:
            n = 0
            for val in interval:
                total += 1
                if val * hz > 1000000:
                    n += 1
                    longest = max(n, longest)
                    over += 1
                else:
                    n = 0
        ans[str(hz)] = dict(
            over=over,
            total=total,
            maxStreak=longest,
            rate=round(100 * over / total, 3) if total else None,
        )
    return ans


def reduction(a, b):
    return 100 * (1 - b / a) if a else None


def paired(samples):
    # Keep measurements paired to limit effects of machine drift or test order.
    if not samples:
        return None
    values = [reduction(a, b) for a, b in samples if a]
    if not values:
        return None
    ci = None
    if len(values) >= 6:
        r = random.Random(20261225)
        v = sorted(median(r.choices(values, k=len(values))) for _ in range(4000))
        ci = [round(quantile(v, f), 2) for f in (0.025, 0.975)]
    return dict(
        n=len(values),
        median=round(median(values), 2),
        range=[round(min(values), 2), round(max(values), 2)],
        interval=ci,
        positive=sum(v > 0 for v in values),
        each=[round(x, 2) for x in values],
    )


def release_steps(run):
    """Check actual up-event steps, separately from the controller itinerary."""
    index = run["columns"].index("input")
    items = [[i, row[index]] for i, row in enumerate(run["rows"], 1) if row[index]]
    if any(type(n) is not int or n < 1 for _, n in items) or sum(n for _, n in items) != sum(
        e["upCount"] for e in run["visits"]
    ):
        raise ValueError("Input count mismatch")
    cursor = 0
    for e in run["visits"]:
        emitted = 0
        while cursor < len(items) and items[cursor][0] <= e["end"]:
            step, count = items[cursor]
            if not (e["begin"] < step <= e["inputEnd"]):
                raise ValueError("Input outside its action")
            emitted += count
            cursor += 1
        if emitted != e["upCount"]:
            raise ValueError("Input assigned to a different action")
    return items


def validate(runs):
    if not runs:
        raise ValueError("No replay")
    r = runs[0]
    columns = r["columns"]
    if not columns or columns[0] != "us" or len(set(columns)) != len(columns) or "input" not in columns:
        raise ValueError("Invalid replay units or counters")

    def boundaries(run):
        return [
            (v["id"], v["group"], v["position"], v["begin"], v["inputEnd"], v["end"], v["upCount"])
            for v in run["visits"]
        ]

    names = boundaries(r)
    if set(r["groups"]) != {v["group"] for v in r["visits"]}:
        raise ValueError("Stage definitions differ from recorded visits")
    input_order = None
    for t in runs:
        if tuple(t["columns"]) != tuple(r["columns"]):
            raise ValueError("Counters changed")
        if len(t["rows"]) != len(r["rows"]) or t["itinerary"] != r["itinerary"]:
            raise ValueError("Changed route or positions")
        if t["groups"] != r["groups"] or boundaries(t) != names or t["virtual"] != r["virtual"]:
            raise ValueError("Action sequence or virtual clock differs")
        if t["mode"] != r["mode"] or t["host"] != r["host"]:
            raise ValueError("Mismatched replay context")
        if t["dirty"] != r["dirty"] or t["schedule"] != r["schedule"]:
            raise ValueError("Changed redraw sequence")
        if (
            not t["visits"]
            or t["visits"][0]["begin"] != 0
            or t["visits"][-1]["end"] != len(t["rows"])
            or any(x["end"] != y["begin"] for x, y in zip(t["visits"], t["visits"][1:]))
        ):
            raise ValueError("Unattributed steps in profile")
        if any(len(row) != len(t["columns"]) or row[0] < 0 for row in t["rows"]):
            raise ValueError("Invalid metric shape")
        if not t["proof"] and t["images"]:
            raise ValueError("Mixed timing and readback")
        if any(e["begin"] >= e["inputEnd"] or e["inputEnd"] > e["end"] for e in t["visits"]):
            raise ValueError("Invalid input boundaries")
        actual = release_steps(t)
        if input_order is not None and actual != input_order:
            raise ValueError("Actual input timing differs")
        input_order = actual
    return True


def check_draw_audit(record):
    draws = record.get("draws") if record else None
    if (not draws or not 0 < draws["clipped"] <= draws["frames"] <= record["total"] - record["retained"]
            or not 0 < draws["pixels"] < draws["fullPixels"]
            or record.get("verifiedDraws") != draws["frames"] or not draws["plan"]):
        raise ValueError("Incomplete regional redraw proof")
    return draws


def verify(left, right, audit=None, control=None):
    validate([left, right] + [t for t in (audit, control) if t])
    if not left["proof"] or not right["proof"] or not left["images"] or left["images"] != right["images"]:
        raise ValueError("Image or readback schedule mismatch")
    for measured, check in ((left, control), (right, audit)):
        if "draws" in measured:
            expected = check_draw_audit(check["audit"] if check else None)
            if expected != check.get("draws"):
                raise ValueError("Readback does not describe the audited draws")
        if measured["holds"] and not check:
            raise ValueError("Retained frame proof missing")
        if check:
            proof = check["audit"]
            if (
                check["build"] != measured["build"]
                or check["name"] != measured["name"]
                or proof is None
                or proof["wrong"]
                or not proof["retained"]
                or check["proof"]
            ):
                raise ValueError("Unverified retained presentation")
    return dict(
        steps=len(left["rows"]),
        actions=len(left["visits"]),
        positions=True,
        matches=len(left["images"]),
        keys=[x["key"] for x in left["images"]],
        images=left["images"],
        context=left["host"],
        names=[left["name"], right["name"]],
        builds=[left["build"], right["build"]],
        route=left["itinerary"],
        dirty=left["dirty"],
        schedule=left["schedule"],
        releases=release_steps(left),
        audit=audit["audit"] if audit else None,
        controlAudit=control["audit"] if control else None,
        paths=[left["path"], right["path"]],
        calls=[left["hda"], right["hda"]],
        checks=right["passed"],
    )


def mean_runs(stats):
    return {k: median(v[k] for v in stats) for k in stats[0]}


def total(rows, keys):
    return dict(zip(keys, map(sum, zip(*rows))))


def compact(runs, group=None):
    if any(r["proof"] or r["audit"] for r in runs):
        raise ValueError("Performance includes readback")
    keys = runs[0]["columns"]
    col = {k: i for i, k in enumerate(keys)}
    samples = []
    per_run = []
    timings = []
    visits = []
    spans = []
    large = []
    first = []
    ui = []
    draw = []
    working = []
    for trial in runs:
        raw = trial["rows"]
        group_rows = []
        reached = []
        for n, e in enumerate(trial["visits"]):
            if group and e["group"] != group:
                continue
            rows = raw[e["begin"] : e["end"]]
            visits.append(e)
            reached.append(e)
            group_rows.extend(rows)
            if group:
                spans.append([r[0] for r in rows])
            if "largeUs" in e:
                large.append(e["largeUs"])
            if "firstUs" in e:
                first.append(e["firstUs"])
        if not group:
            group_rows = raw
            spans.append([r[0] for r in raw])
        assert reached and group_rows
        counters = total(group_rows, keys)
        counters["rest"] = counters["us"] - sum(
            counters[k] for k in ("timer", "events", "paint", "upload", "show")
        )
        samples.append(counters)
        active_times = [row[0] for row in group_rows if row[col["active"]]]
        if not group:
            per_run.append(
                dict(
                    active95=ms(quantile(active_times, 0.95)),
                    p99=ms(quantile([row[0] for row in raw], 0.99)),
                    longest=ms(max(row[0] for row in raw)),
                    rss=round(max(e["peakKiB"] for e in reached) / 1024, 1),
                    over60=sum(row[0] * 60 > 1_000_000 for row in raw),
                    setup=ms(trial["setupUs"]),
                )
            )
        working.extend(active_times)
        draw.extend(row[0] for row in group_rows if row[col["submitted"]])
        timings.extend(row[0] for row in group_rows)
        ui.append(len(reached))
    assert len(set(ui)) == 1
    aggregate = mean_runs(samples)
    n = len(samples)
    return dict(
        actions=ui[0],
        steps=len(timings) // n,
        time=ms(aggregate["us"]),
        totals=aggregate,
        perRun=per_run,
        values=[ms(t["us"]) for t in samples],
        stats=distribution(timings),
        active=distribution(working),
        submitted=distribution(draw),
        budgets=limits(spans),
        large=distribution(large),
        first=distribution(first),
        responses=sum(e["upCount"] == 1 for e in visits),
        peak=round(
            median(
                max(e["peakKiB"] for e in t["visits"] if not group or e["group"] == group) for t in runs
            )
            / 1024,
            1,
        ),
        inputMiB=round(aggregate["received"] / 262144, 2),
        sentMiB=round(aggregate["submitted"] / 262144, 2),
        presented=aggregate["presents"],
        held=aggregate["skipped"],
        unchanged=aggregate["empty"],
        elapsed=round(median(t["elapsed"] for t in runs), 2) if not group else None,
        cpu=round(median(t["process"]["ru_utime"] + t["process"]["ru_stime"] for t in runs), 2)
        if not group
        else None,
    )


def trace(runs):
    result = []
    top = []
    ix = {k: i for i, k in enumerate(runs[0]["columns"])}
    for idx, e in enumerate(runs[0]["visits"]):
        start, end = e["begin"], e["end"]
        times = [t["rows"][start:end] for t in runs]
        hits = [t["visits"][idx] for t in runs]
        cost = [sum(r[0] for r in x) for x in times]
        maxTimes = [max(r[0] for r in x) for x in times]
        val = distribution([r[0] for x in times for r in x])
        v = dict(
            id=e["id"],
            group=e["group"],
            title=e["label"],
            n=end - start,
            start=start,
            time=ms(median(cost)),
            typicalMax=ms(median(maxTimes)),
            stats=val,
            rss=round(median(v["rssKiB"] for v in hits) / 1024, 2),
            anon=round(median(v["anonKiB"] for v in hits) / 1024, 2),
            heap=round(
                median([r[ix["heapKiB"]] for x in times for r in x if r[ix["heapKiB"]]] or [0]) / 1024, 2
            ),
            large=distribution([v["largeUs"] for v in hits if "largeUs" in v]),
            response=distribution([v["firstUs"] for v in hits if "firstUs" in v]),
            frames=median(sum(r[ix["presents"]] for r in x) for x in times),
            held=median(sum(r[ix["skipped"]] for r in x) for x in times),
        )
        result.append(v)
        for i in range(end - start):
            costs = [x[i][0] for x in times]
            top.append(
                dict(
                    event=idx,
                    step=i + start + 1,
                    median=ms(median(costs)),
                    max=ms(max(costs)),
                    parts=[
                        ms(median(x[i][ix[k]] for x in times))
                        for k in ("paint", "upload", "show", "timer", "events")
                    ],
                )
            )
    return dict(actions=result, hot=sorted(top, key=lambda e: -e["median"])[:20])


def match(left, right, proof=None, order=None):
    runs = left + right
    validate(runs)
    if any(t.get("proof") or t.get("audit") for t in runs):
        raise ValueError("Readback inside timed comparison")
    if any(len({(t["name"], t["build"]) for t in group}) != 1 for group in (left, right)):
        raise ValueError("Build identity changed")
    if (
        not proof
        or not proof.get("positions")
        or not proof.get("images")
        or proof.get("matches") != len(proof["images"])
        or proof.get("steps") != len(runs[0]["rows"])
        or proof.get("actions") != len(runs[0]["visits"])
    ):
        raise ValueError("Missing or incomplete independent image verification")
    if (
        proof["context"] != runs[0]["host"]
        or proof["names"] != [left[0]["name"], right[0]["name"]]
        or proof["route"] != runs[0]["itinerary"]
        or proof["schedule"] != runs[0]["schedule"]
        or proof.get("releases") != release_steps(runs[0])
        or proof["dirty"] != runs[0]["dirty"]
        or proof["builds"] != [left[0]["build"], right[0]["build"]]
    ):
        raise ValueError("Invalid proof or driver identity")
    if order is not None and not (len(left) == len(right) == len(order) and set(order) <= {"AB", "BA"}):
        raise ValueError("Bad pair order")

    def section(group=None):
        a = compact(left, group)
        b = compact(right, group)
        return dict(
            before=a,
            after=b,
            paired=paired(list(zip(a["values"], b["values"]))) if order else None,
            delta=round(reduction(a["time"], b["time"]), 2),
        )

    case = section()
    case.update(
        proofs=proof,
        groups=[dict(id=k, label=v, **section(k)) for k, v in runs[0]["groups"].items()],
        trace=[trace(left), trace(right)],
        order=order,
        ids=[left[0]["name"], right[0]["name"]],
        samples=[len(left), len(right)],
        mode=right[0]["mode"],
        simulationMs=right[0]["virtual"] - 1,
        context=runs[0]["host"],
        stable=runs[0]["itinerary"],
        binaries=[left[0]["build"], right[0]["build"]],
    )
    for k, list_ in (("before", left), ("after", right)):
        case[k]["heldNew"] = median(t["holds"] for t in list_)
        case[k]["setupMs"] = ms(median(t["setupUs"] for t in list_))
    # Snapshot requests explicitly disable retention. The no-snapshot audit
    # plan must agree with every timed run, never with the readback run.
    for side, key in ((left, "controlAudit"), (right, "audit")):
        record = proof.get(key)
        if any("draws" in t for t in side) or (record and "draws" in record):
            expected = check_draw_audit(record)
            if any(t.get("draws") != expected for t in side):
                raise ValueError("Different steps or rectangles for regional redraws")
        if any(t["holds"] for t in side) and not record:
            raise ValueError("Missing retained-presentation audit")
        if record:
            if record["wrong"] or any(record["retained"] != t["holds"] for t in side):
                raise ValueError("Different count of proposed and realized holds")
            if any(record["plan"] != t["holdPlan"] for t in side):
                raise ValueError("Retained a different sequence of frames")
    return case


def clock_differences(left, right):
    """Use complete paired runs as clusters. Never resample individual taps."""
    out = {}
    groups = {
        "all": None,
        "story": {"text"},
        "menu": {"save", "option", "load"},
        "back": {"saveBack", "optionBack", "loadBack"},
    }
    n = len(left)
    draws = []
    if n >= 6:
        r = random.Random(20261225)
        draws = [r.choices(range(n), k=n) for _ in range(4000)]
    for key, names in groups.items():

        def rows(trials):
            return [
                [x["largeUs"] for x in trial["actions"] if names is None or x["name"] in names]
                for trial in trials
            ]

        a, b = rows(left), rows(right)
        # A dropped response is surfaced as missing coverage. Do not select a faster subset.
        if not all(a) or any(t is None for sample in a + b for t in sample):
            out[key] = None
            continue

        def observed(indices):
            u = sorted(t for i in indices for t in a[i])
            v = sorted(t for i in indices for t in b[i])
            idx = ceil(len(u) * 0.95) - 1
            return median(v) - median(u), v[idx] - u[idx]

        actual = observed(range(n))
        # Sorting makes permutations of the same set of runs identical.
        seen = {}
        points = []
        for draw in draws:
            batch = tuple(sorted(draw))
            if batch not in seen:
                seen[batch] = observed(batch)
            points.append(seen[batch])

        def summary(index):
            values = [item[index] for item in points]
            interval = [ms(quantile(values, p)) for p in (0.025, 0.975)] if values else None
            return dict(change=ms(actual[index]), interval=interval)

        out[key] = dict(p50=summary(0), p95=summary(1), pairs=n, draws=len(draws))
    return out


def live(left, right, order):
    if not left or len(left) != len(right) or len(order) != len(left) or set(order) - {"AB", "BA"}:
        raise ValueError("Incomplete wall pairs")
    for group in (left, right):
        if len({(t["build"], t["name"]) for t in group}) != 1:
            raise ValueError("Changed real-time program")
        for t in group:
            if t["clock"] != "wall" or not t["actions"] or len(t["actions"]) != t["up"]:
                raise ValueError("Missing wall actions")
            if any(a[k] is not None and a[k] < 0 for a in t["actions"] for k in ("firstUs", "largeUs")):
                raise ValueError("Negative response")
            if [(a["name"], a["position"]) for a in t["actions"]] != [
                (a["name"], a["position"]) for a in left[0]["actions"]
            ]:
                raise ValueError("Real-time actions differ")
    all_runs = left + right
    for key in ("state", "host", "boot", "samples", "up"):
        if any(t[key] != left[0][key] for t in all_runs):
            raise ValueError("Wall replay mismatch " + key)

    def section(runs):
        spans = [r for t in runs for r in t["actions"]]
        results = {}
        for k, names in {
            "all": None,
            "story": {"text"},
            "menu": {"save", "option", "load"},
            "back": {"saveBack", "optionBack", "loadBack"},
        }.items():
            entries = [r for r in spans if names is None or r["name"] in names]
            results[k] = dict(
                first=distribution([r["firstUs"] for r in entries if r.get("firstUs") is not None]),
                large=distribution([r["largeUs"] for r in entries if r.get("largeUs") is not None]),
                n=len(entries),
            )
        return dict(
            windows=results,
            median={
                k: round(median(t[k] for t in runs), 3)
                for k in ("setup", "elapsed", "cpu", "interactive", "shown", "held")
            },
            samples=len(runs),
        )

    return dict(
        before=section(left),
        after=section(right),
        ids=[left[0]["name"], right[0]["name"]],
        binaries=[left[0]["build"], right[0]["build"]],
        cpu=paired([(a["cpu"], b["cpu"]) for a, b in zip(left, right)]),
        order=order,
        matched=left[0]["state"],
        responseChanges=clock_differences(left, right),
    )


def new_stalls(case, reference):
    """Flag only previously unseen post-title pauses. No significance claim."""
    current = case["trace"][1]["actions"]
    old = reference["trace"][1]["actions"]
    stalls = []
    for i, (now, past) in enumerate(zip(current, old, strict=True)):
        if any(now[k] != past[k] for k in ("id", "group", "start", "n")):
            raise ValueError("Action boundaries changed")
        if now["group"] != "start" and now["stats"]["worst"] > 100 >= past["stats"]["worst"]:
            stalls.append(
                dict(
                    event=i,
                    label=now["title"],
                    previous=past["stats"]["worst"],
                    current=now["stats"]["worst"],
                )
            )
    return stalls


def screening(case, reference):
    """Reference range is descriptive. Do not make significance claims about one run."""
    if (
        case["mode"] != "quick"
        or case["stable"] != reference["stable"]
        or case["proofs"]["dirty"] != reference["proofs"]["dirty"]
        or case["proofs"]["schedule"] != reference["proofs"]["schedule"]
        or case["proofs"].get("releases") != reference["proofs"].get("releases")
    ):
        raise ValueError("Non-equivalent route for screening")

    def band(new, old):
        lo = min(old["values"])
        hi = max(old["values"])
        now = new["time"]
        return dict(
            min=lo,
            max=hi,
            median=old["time"],
            current=now,
            status="above" if now > hi else ("below" if now < lo else "inside"),
        )

    alerts = []
    for k, label, unit in (
        ("active95", "活跃步 P95", "ms"),
        ("p99", "全程 P99", "ms"),
        ("longest", "最慢单步", "ms"),
        ("over60", "超过 16.7 ms", "次"),
        ("rss", "进程内存峰值", "MiB"),
        ("setup", "启动准备", "ms"),
    ):
        a = [t[k] for t in reference["after"].get("perRun", []) if t[k] is not None]
        b = [t[k] for t in case["after"].get("perRun", []) if t[k] is not None]
        if a and b:
            alerts.append(
                dict(
                    label=label, unit=unit, **band({"time": median(b)}, {"time": median(a), "values": a})
                )
            )

    existing = {x["id"]: x["after"] for x in reference["groups"]}
    entries = [
        dict(id=x["id"], label=x["label"], **band(x["after"], existing[x["id"]])) for x in case["groups"]
    ]
    return dict(
        reference=reference["ids"][1],
        newStalls=new_stalls(case, reference),
        samples=reference["samples"][1],
        all=band(case["after"], reference["after"]),
        stages=entries,
        counters=alerts,
        above=sum(x["status"] == "above" for x in entries),
        sameBuild=case["binaries"][1] == reference["binaries"][1],
    )
