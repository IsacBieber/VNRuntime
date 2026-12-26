"""No ADB, device, live frame or project data needed."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
from vnperf.android_frames import SurfaceTargets, Window, active_layer, parse_latency, mem_mib, MAX_TIME


class Frames(unittest.TestCase):
    def setUp(self):
        self.a = "org.example.reader"
        self.b = self.a + ".dev"
        self.title = "SurfaceView[" + self.a + "/.Book](BLAST)#12"
        self.other = "SurfaceView - " + self.b + "/.Book#13"
        self.targets = SurfaceTargets((self.a, self.b))

    def test_shapes(self):
        for bad in ([], self.a, [""], ["a_"], ["a.1b"], ["a.b /x"]):
            self.assertRaises(ValueError, SurfaceTargets, bad)
        self.assertEqual(self.targets.owner(self.title), self.a)
        self.assertEqual(self.targets.owner(self.other), self.b)
        listing = "\n".join((self.title, self.other, self.title, "nothing", self.a))
        self.assertEqual(self.targets.layers(listing), [self.title, self.other])
        self.assertEqual(SurfaceTargets([self.a]).layers(listing), [self.title])

    def test_not_a_package_substring(self):
        for label in (self.title.replace(self.a, "some."+self.a), self.title.replace(self.a, self.a+".other"),
                      self.title.replace(self.a, self.a+"_dev"), self.other+self.title, self.title+"\x00",
                      self.title+"\n", self.title+"a"*400, self.title+" "+self.b,
                      "SurfaceView[another.app/book] parent "+self.a, "Non"+self.title,
                      self.title.replace("SurfaceView", "ActivityRecord")):
            self.assertIsNone(self.targets.owner(label),label)

    def choose(self, first, second):
        data={self.title:iter(first), self.other:iter(second)}
        next_row = lambda name: (16666667,[next(data[name])])
        return active_layer([self.title,self.other], next_row, lambda _:None)

    def test_growing_surface(self):
        self.assertEqual(self.choose([2,2,2],[8,11,14]),(self.other,[14]))
        self.assertRaises(RuntimeError,self.choose,[1,2],[7,8])
        self.assertRaises(RuntimeError,self.choose,[4,5,5],[1,1,2])
        self.assertRaises(RuntimeError,self.choose,[1]*7,[7]*7)
        self.assertRaises(RuntimeError,active_layer,[],None)
        self.assertRaises(RuntimeError,active_layer,list(range(13)),None)

    def test_missing_then_old(self):
        values=iter([(None,[]),(16666667,[45]),(16666667,[45]),(16666667,[49])])
        self.assertEqual(active_layer(["one"],lambda _:next(values),lambda _:None),("one",[49]))
        values=iter([(16666667,[12]),(16666667,[5]),(16666667,[6]),(16666667,[18])])
        self.assertEqual(active_layer(["one"],lambda _:next(values),lambda _:None),("one",[18]))

    def test_no_missing_data_interpolation(self):
        w=Window([500])
        w.feed(16666667,[500,1000,2000])
        w.feed(None,[])
        w.feed(16666667,[2000,3000,4000])
        w.feed(16666667,[5000,6000,7000])
        self.assertEqual((w.holes,w.lost,w.count,len(w.gaps)),(1,1,7,4))
        self.assertRaises(RuntimeError,w.summary)
        w.feed(8333333,[7000]+[i*10000000 for i in range(1,14)]+[1300000000])
        out=w.summary()
        self.assertEqual((out["p95"],out["long"]),(10,1))
        self.assertEqual(out["period"],[8.333,16.667])
        self.assertEqual(len(out["endOffsetMs"]),out["intervals"])

    def test_android_fields(self):
        fixture=f"8333333\n0 100 2\n1 88 3\n1 100 5\n2 -1 2\n3 {MAX_TIME} 2\n3 0 5\nbad line"
        self.assertEqual(parse_latency(fixture),(8333333,[88,100]))
        self.assertEqual(parse_latency("denied"),(None,[]))
        self.assertEqual(parse_latency("999999\n1 2 3"),(None,[]))
        self.assertEqual(parse_latency("8333333\n1 "+"9"*6000+" 0"),(8333333,[]))
        self.assertEqual(mem_mib("TOTAL PSS: 512,000 TOTAL RSS: 9999999"),500)
        self.assertEqual(mem_mib("  TOTAL 1536 83"),1.5)
        for bad in ("TOTAL PSS: ,","TOTAL PSS: 12,,3","no data"):
            self.assertIsNone(mem_mib(bad))


if __name__ == "__main__":
    unittest.main()
