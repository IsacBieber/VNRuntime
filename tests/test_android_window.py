"""Pure Android HWUI fixtures. No device, system command or personal output."""
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
from vnperf.android_window import parse, WindowTimings

APP = "org.example.reader"
WIN = APP + "/" + APP + ".Library"
SHORT = APP + "/.Library"
NAMES = [WIN, SHORT]
HEADER = "Flags,FrameTimelineVsyncId,IntendedVsync,FrameDeadline,FrameCompleted,"
MARKER = "---PROFILEDATA---"
MS = 1_000_000


def row(id, work=10*MS, flag=0, deadline=16*MS):
    start=id*100*MS
    done = start+work if work is not None else 0
    return f"{flag},-1,{start},{start+deadline},{done},"


def block(*entries, name=WIN, header=HEADER):
    return "\n".join(["Window: "+name,"Aggregated totals",MARKER,header,*entries,MARKER])


def dump(*rows, name=WIN, header=HEADER, process=APP, pid=95):
    return "\n".join(["Graphics information",f"** Graphics info for pid {pid} [{process}] **",
                      block(*rows,name=name,header=header)])


def tracker(*rows):
    return WindowTimings(dump(*rows),APP,NAMES)


class Frames(unittest.TestCase):
    def test_unique_package_and_window(self):
        text=dump(row(51),process=APP+".dev",pid=12)+"\n"+dump(row(1))+"\n"+block(row(12),name=WIN+"Other")
        owner,records=parse(text,APP,NAMES)
        self.assertEqual((95,WIN),owner[:2])
        self.assertEqual([100*MS],list(records))
        for bad in [text+"\n"+dump(row(1)),text+"\n"+block(row(2),name=SHORT),
                    dump(row(1),name=WIN+"Other"),dump(row(1),process=APP+":helper"),
                    dump(row(1),name="prefix "+WIN),dump(row(1),pid=0),dump(row(1),pid="A")]:
            with self.assertRaises(ValueError):
                parse(bad,APP,NAMES)
        with self.assertRaises(ValueError):
            parse(text,APP,WIN)

    def test_column_lookup_and_old_header(self):
        header="Flags,FrameCompleted,IntendedVsync,Unused"
        counter=WindowTimings(dump(name=SHORT,header=header),APP,NAMES)
        counter.feed(dump("0,20000000,5000000,-1",name=SHORT,header=header))
        self.assertEqual(counter.summary()["p95ms"],15)
        self.assertEqual(counter.summary()["deadlines"],0)

    def test_incomplete_or_ambiguous(self):
        for bad in [dump(row(1))[:-4],dump(row(1),header="Flags"),dump(row(1),header=HEADER+"Flags,"),
                    dump(row(0)),dump(row(1),row(1,20)),dump("0,bad,3,4,5,"),
                    dump("0,1,2,3,"),dump("0,1,2,3,9223372036854775808,"),dump(row(1,flag=-1))]:
            with self.assertRaises(ValueError):
                parse(bad,APP,NAMES)
        self.assertEqual(len(parse(dump(row(1),row(1)),APP,NAMES)[1]),1)

    def test_no_preexisting_or_duplicate(self):
        counter=tracker(row(2),row(1),row(3,None))
        counter.feed(dump(row(2),row(3),row(4),row(5,None)))
        self.assertEqual(counter.summary()["count"],1)
        self.assertEqual(counter.summary()["pending"],1)
        second=dump(row(5,20*MS),row(4),row(6,15*MS))
        counter.feed(second)
        counter.feed(second)
        summary=counter.summary()
        self.assertEqual((summary["p50ms"],summary["p95ms"],summary["count"]),(15,20,3))
        self.assertEqual((summary["deadlines"],summary["afterDeadline"]),(3,1))
        self.assertEqual((summary["pending"],summary["nonoverlap"]),(0,0))

    def test_rejected_rows_and_eviction(self):
        counter=tracker(row(1))
        counter.feed(dump(row(1),row(2,flag=8),row(3,-1),row(4,None),row(5,(1<<63)-1-500*MS)))
        summary=counter.summary()
        self.assertEqual((summary["flagged"],summary["invalid"],summary["pending"]),(1,1,2))
        self.assertEqual((summary["count"],summary["p95ms"]),(0,None))
        counter.feed(dump(row(7)))
        summary=counter.summary()
        self.assertEqual((summary["count"],summary["nonoverlap"],summary["lostPending"]),(1,1,2))

    def test_exact_time_boundaries(self):
        counter=tracker()
        counter.feed(dump(*[row(i+1, ns,deadline=ns) for i,ns in enumerate(
            [16_666_666,16_666_667,33_333_333,33_333_334])]))
        s=counter.summary()
        self.assertEqual((s["over60Hz"],s["over30Hz"],s["afterDeadline"]),(3,1,0))
        self.assertEqual(s["p50ms"],25.0)
        self.assertEqual(s["p95ms"],33.3333)

    def test_restart_or_schema_change_fails(self):
        for text in [dump(row(2),pid=96),dump(row(2),name=SHORT),dump(),dump(row(1)),
                     dump("0,210000000,200000000",header="Flags,FrameCompleted,IntendedVsync")]:
            c=tracker(row(2))
            with self.assertRaises(ValueError):
                c.feed(text)
            self.assertEqual(c.summary()["snapshots"],0)

    def test_rotating_ring(self):
        c=tracker(row(1))
        for i in range(2,1301):
            start=max(1,i-11)
            c.feed(dump(*[row(j,j*1000) for j in range(start,i+1)]))
        s=c.summary()
        self.assertEqual(s["count"],1299)
        self.assertEqual(s["nonoverlap"],0)
        self.assertEqual(s["worstMs"],1.3)
        self.assertNotIn(APP,str(s))


if __name__=="__main__":
    unittest.main()
