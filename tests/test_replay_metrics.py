"""Portable application replay contract. No game files, devices or native runner."""

import sys
import unittest
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from vnperf.metrics import limits, match, paired, validate, verify


def sample(name, durations, *, readback=False):
    columns = "us timer events paint upload show presents submitted received empty skipped heapKiB active input".split()
    rows = [
        [duration, 2, 1, 10, 5, 2, 1, 400, 400, 0, 0, 1024, 1, int(i == 1)]
        for i, duration in enumerate(durations)
    ]
    visits = [
        dict(
            id=action,
            label=action,
            group=action,
            position=step,
            begin=step,
            inputEnd=step + 1,
            end=step + 1,
            upCount=step,
            peakKiB=3072,
            rssKiB=2048,
            anonKiB=1024,
        )
        for step, action in enumerate(("start", "read"))
    ]
    return dict(
        name=name,
        mode="example",
        build="binary-" + name,
        host={"cpu": [0]},
        columns=columns,
        rows=rows,
        groups={"start": "Start", "read": "Read"},
        visits=visits,
        itinerary="same-state",
        dirty="same-area",
        schedule="same-redraws",
        images=[dict(key="read", digest="pixels", step=2)] if readback else [],
        passed=["read"],
        path=[],
        hda=None,
        proof=readback,
        audit=None,
        holds=0,
        holdPlan="empty",
        virtual=41,
        elapsed=0.04,
        setupUs=1000,
        process=dict(ru_utime=0.03, ru_stime=0.001),
    )


class Contract(unittest.TestCase):
    def setUp(self):
        self.a = sample("A", [10000, 20000])
        self.b = sample("B", [10000, 12500])
        self.proof = verify(sample("A", [100, 100], readback=True), sample("B", [200, 200], readback=True))

    def test_matched(self):
        r = match([self.a], [self.b], self.proof, ["BA"])
        self.assertEqual(r["paired"]["median"], 25)
        self.assertIsNone(r["paired"]["interval"])
        self.assertEqual(r["before"]["time"], 30)
        self.assertEqual(r["after"]["time"], 22.5)
        self.assertEqual(r["proofs"]["releases"], [[2, 1]])
        self.assertEqual(r["before"]["budgets"]["60"]["over"], 1)
        self.assertEqual(r["after"]["budgets"]["60"]["over"], 0)
        # A single screening run may be checked against several baseline runs.
        x = match([self.a, self.a], [self.b], self.proof)
        self.assertIsNone(x["paired"])

    def test_missing_or_incomplete_proof(self):
        for record in (
            None,
            {},
            dict(self.proof, matches=0),
            dict(self.proof, steps=8),
            dict(self.proof, actions=3),
            dict(self.proof, images=[]),
        ):
            with self.subTest(proof=bool(record)):
                self.assertRaises(ValueError, match, [self.a], [self.b], record, ["AB"])

    def test_every_program_identity(self):
        self.assertRaises(
            ValueError,
            match,
            [self.a, self.a],
            [self.b, dict(self.b, name="other")],
            self.proof,
            ["AB", "BA"],
        )

    def test_action_boundaries(self):
        for key, value in (("group", "start"), ("position", 111), ("id", "wrong")):
            b = deepcopy(self.b)
            b["visits"][1][key] = value
            with self.subTest(key=key):
                self.assertRaises(ValueError, validate, [self.a, b])

    def test_wrong_clock_and_units(self):
        for trial in (dict(self.b, virtual=51), dict(self.b, groups={"start": "Start"})):
            self.assertRaises(ValueError, validate, [self.a, trial])
        bad = deepcopy(self.b)
        bad["columns"][:2] = ["timer", "us"]
        self.assertRaises(ValueError, validate, [bad])

    def test_no_mixing_counts_and_readback(self):
        bad = deepcopy(self.b)
        bad["rows"][1][-1] = 0
        self.assertRaises(ValueError, validate, [bad])
        a = sample("A", [100, 100], readback=True)
        self.assertRaises(ValueError, match, [a], [self.b], self.proof, ["AB"])
        self.assertRaises(ValueError, match, [self.a], [self.b], self.proof, ["AB", "BA"])
        self.assertRaises(ValueError, match, [self.a], [dict(self.b, holds=1)], self.proof, ["BA"])

    def test_regions_need_the_exact_same_coordinates(self):
        draws = dict(plan="step:1/2 x21 y31", frames=1, clipped=1, pixels=24, fullPixels=1600)
        a = sample("A", [10, 20], readback=True)
        b = sample("B", [20, 30], readback=True)
        b.update(draws=draws)
        measured = dict(self.b, draws=draws, holds=1, holdPlan="step:2/1")
        audit = dict(
            self.b,
            draws=draws,
            audit=dict(total=2, retained=1, plan="step:2/1", wrong=0, draws=draws, verifiedDraws=1),
        )
        proof = verify(a, b, audit)
        match([self.a], [measured], proof, ["AB"])
        self.assertRaises(ValueError, verify, a, b)
        self.assertRaises(ValueError, match, [self.a], [measured], self.proof, ["AB"])
        for plan in ["step:2/1 x21 y31", "step:1/2 x20 y31"]:
            changed = dict(measured, draws=dict(draws, plan=plan))
            self.assertRaises(ValueError, match, [self.a], [changed], proof, ["AB"])
        self.assertRaises(ValueError, match, [self.a], [self.b], proof, ["BA"])

    def test_regions_reject_incomplete_full_frame_readback(self):
        a = sample("A", [10, 20], readback=True)
        draws = dict(plan="x", frames=1, clipped=1, pixels=24, fullPixels=1600)
        b = dict(sample("B", [20, 30], readback=True), draws=draws)
        audit = dict(total=2, retained=1, plan="step:2", wrong=0, draws=draws, verifiedDraws=1)
        for changes in (
            {"verifiedDraws": 0},
            {"draws": dict(draws, plan="y")},
            {"draws": dict(draws, clipped=2)},
            {"draws": dict(draws, pixels=0)},
            {"draws": dict(draws, pixels=1601)},
            {"total": 1},
        ):
            r = dict(self.b, draws=draws, audit={**audit, **changes})
            self.assertRaises(ValueError, verify, a, b, r)

    def test_offline_page_uses_archived_files_and_escapes_embedded_data(self):
        from tempfile import TemporaryDirectory

        from vnperf.report import standalone

        with TemporaryDirectory() as path:
            assets = Path(path)
            template = "/* CSS */|/* SCRIPT */|/* PAYLOAD */"
            (assets / "report.html").write_text(template, encoding="utf8")
            (assets / "viewer.js").write_text("f()", encoding="utf8")
            (assets / "viewer.css").write_text("*{}", encoding="utf8")
            self.assertEqual(
                standalone({"name": "</script>&更新"}, assets),
                r'*{}|f()|{"name":"\u003c/script\u003e\u0026更新"}',
            )
            (assets / "report.html").write_text(template * 2, encoding="utf8")
            self.assertRaises(ValueError, standalone, {}, assets)
            self.assertRaises(ValueError, standalone, {"value": float("nan")})

    def test_no_spanning_processes(self):
        self.assertEqual(limits([[20000, 21000], [33000, 20000]])["60"]["maxStreak"], 2)
        self.assertEqual(limits([[20000, 20001]])["50"]["over"], 1)
        self.assertEqual(paired([(10, 9)] * 6)["interval"], [10.0, 10.0])


class Workload(unittest.TestCase):
    @staticmethod
    def pair(mode, steps, candidate="B", n=2):
        def run(key, t, proof):
            row = sample(key, [10000, t], readback=proof)
            row["mode"] = mode
            row["host"] = {"cpu": [1 if mode == "read" else 2]}
            return row

        check = verify(run("A", steps, True), run(candidate, steps, True))
        return (
            [run("A", steps, False) for _ in range(n)],
            [run(candidate, steps // 2, False) for _ in range(n)],
            check,
            ["AB", "BA"][:n],
        )

    def test_whole_suite_counts_active_steps_and_keeps_peak_per_process(self):
        from vnperf.suite import compare_routes

        routes = {k: self.pair(k, t) for k, t in (("read", 20000), ("menu", 110000))}
        x = compare_routes(routes, ("menu", "read"))
        self.assertEqual(list(x["cases"]), ["menu", "read"])
        self.assertEqual(x["activity"]["steps"], {"before": [2, 2], "after": [2, 2]})
        self.assertEqual(x["activity"]["rates"]["60"]["median"], {"before": 100, "after": 50})
        self.assertEqual(x["totals"]["peakMiB"]["median"], {"before": 3, "after": 3})
        self.assertEqual(x["totals"]["over100"]["median"], {"before": 1, "after": 0})
        self.assertEqual(x["totals"]["seconds"]["median"], {"before": 0.15, "after": 0.085})
        self.assertEqual(x["totals"]["seconds"]["pairs"]["before"]["median"], 43.33)
        remaining = compare_routes(routes, ("menu", "read"), startup=None)
        self.assertEqual(remaining["activity"]["steps"]["before"], [4, 4])

    def test_suite_rejects_unpaired_scans_and_different_builds(self):
        from vnperf.suite import compare_routes

        valid = self.pair("read", 13000)
        cases = {"read": valid}
        for invalid in ((), ("read", "read"), ("read", "menu"), ("story",)):
            self.assertRaises(ValueError, compare_routes, cases, invalid)
        for other in (
            self.pair("other", 20000),
            self.pair("menu", 26000, "C"),
            self.pair("menu", 25000, n=1),
            (*self.pair("menu", 20000)[:3], None),
        ):
            self.assertRaises(ValueError, compare_routes, dict(cases, menu=other), ("read", "menu"))
        valid[1][0]["proof"] = True
        self.assertRaises(ValueError, compare_routes, cases, ("read",))

    def test_unusable_measurements_cannot_be_averaged_away(self):
        from vnperf.suite import block, observe, study, totals

        t = sample("A", [10000, 12000])
        m = observe(t)
        for broken in (
            dict(m, seconds=float("nan")),
            dict(m, cpu=float("inf")),
            dict(m, over100=-1),
            dict(m, peakMiB=-0.1),
            dict(m, active=0.5),
            dict(m, late={"60": 1}),
        ):
            self.assertRaises(ValueError, block, [m, broken])
        for change in (
            dict(t, process={"ru_stime": 0, "ru_utime": -1}),
            dict(t, rows=[[-5, *t["rows"][0][1:]], t["rows"][1]]),
        ):
            self.assertRaises(ValueError, observe, change)
        for fn in (study, totals):
            self.assertRaises(ValueError, fn, {"one": {"x": [m]}}, 1, "xx")
            self.assertRaises(ValueError, fn, {"one": {"x": [m], "y": [m, m]}}, 1, "xy")
        t["rows"][1][0] = 16666.9
        self.assertRaises(ValueError, observe, t)

    def test_reference_requires_complete_same_build_history(self):
        from vnperf.suite import observe, scan_reference

        run = observe(sample("A", [20000, 17000]))
        series = [
            dict(
                mode=m,
                controls=[run, run],
                samples=[2, 1],
                proofDate="day",
                proofSource="archive",
                ids=["A", "B"],
                binaries=["one", "two"],
            )
            for m in ("read", "menu")
        ]
        self.assertIsNone(scan_reference(series, ("menu",)))
        self.assertEqual(scan_reference(series, ("menu", "read"))["rates"]["60"], 100)
        series[0]["proofDate"] = "other"
        self.assertIsNone(scan_reference(series, ("menu", "read")))


if __name__ == "__main__":
    unittest.main()
