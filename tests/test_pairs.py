"""Raw counter and BGI inputs without a player, browser or game."""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from vnperf.pairs import analyze, measure, table, unique


def case(samples):
    return dict(schema="vnperf-pairs/v1", groups={"stage/task": dict(unit="ms", samples=samples)})


def smoke():
    return dict(schema="synthetic-bgi-bench/v1", mode="benchmark",
                settings=dict(pairs=2, batch=8), validation=dict(everyTimedResultChecked=True),
                modules=dict(Asha256="a"*64, Bsha256="a"*64, sameSource=True),
                cases=[dict(case="short")],
                raw=[dict(case="short", pair=i, order=tag, calls=8, instructionsPerCall=4,
                          instructionsPerSide=32, Ams=1, Bms=0.125, ratioAoverB=8)
                     for i, tag in enumerate(["AB", "BA"])])


class TestPairs(unittest.TestCase):
    def test_pairing_and_order(self):
        obj = case([[1, 2, "AB"], [20, 10, "BA"]])
        report = analyze(obj)
        row = report["groups"]["stage/task"]
        # Median of reductions, not reduction of the two medians.
        self.assertEqual(row["reduction"]["median"], -25)
        self.assertEqual(row["order"]["BA"]["change"], 50)
        self.assertTrue(row["oppositeSigns"])
        self.assertIn("opposite", list(table(report))[-1])
        self.assertIsNone(row["reduction"]["interval"])

    def test_zero_and_replay(self):
        obj = case([[0, 5]] + [[8, 6]] * 6)
        report = analyze(obj)
        row = report["groups"]["stage/task"]
        self.assertEqual(row["reduction"]["interval"], [25, 25])
        self.assertIn("6/7", list(table(report))[-1])
        self.assertEqual(report, analyze(obj))
        zeros = analyze(case([[0, 3, "AB"], [0, 0, "BA"]]))
        self.assertIsNone(zeros["groups"]["stage/task"]["reduction"])
        self.assertIn("0/2", list(table(zeros))[-1])

    def test_bad_records(self):
        for x in ([], [[2]], [[3, 3, "BA"], [1, 1]], [[1, 2, "AA"]], [[1, 2, "AB", "AB"]],
                  [[True, 1]], [[1, float("inf")]], [[1, -1]], [[float("nan"), 2]], [[1, "3"]]):
            with self.subTest(x=x), self.assertRaises(ValueError):
                analyze(case(x))
        with self.assertRaises(ValueError):
            json.loads('{"a":1,"a":2}', object_pairs_hook=unique)
        for obj in (dict(unit="Hz", samples=[[2, 1]]), dict(unit="s", samples=[[1, 2]], extra=True)):
            with self.assertRaises(ValueError):
                measure(obj)
        for name in ("", "a\tb", "=3", "/tmp", "a"*97):
            obj = case([[1, 1]])
            obj["groups"][name] = obj["groups"].pop("stage/task")
            with self.assertRaises(ValueError):
                analyze(obj)

    def test_bgi(self):
        report = analyze(smoke())
        self.assertEqual(2, len(report["warnings"]))
        self.assertEqual(report["groups"]["short"]["reduction"]["median"], 87.5)
        for edit in (dict(pair=0), dict(order="AB"), dict(case="unknown"), dict(calls=9),
                     dict(instructionsPerCall=8, instructionsPerSide=64), dict(instructionsPerSide=8),
                     dict(ratioAoverB=1), dict(Ams=0)):
            obj = smoke()
            obj["raw"][1].update(edit)
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                analyze(obj)
        for edit in (dict(mode="self-test"), dict(settings={"pairs":4,"batch":8}),
                     dict(validation=dict(everyTimedResultChecked=False))):
            with self.assertRaises(ValueError):
                analyze(smoke() | edit)


if __name__ == "__main__":
    unittest.main()
