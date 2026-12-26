"""Parse package-scoped Android HWUI frame records, without contacting a device.

These timings describe the application window. They cannot establish compositor
presentation, game tick rate, frame pacing between updates or input latency.
"""
from dataclasses import dataclass
from math import ceil
import re
from statistics import median

_PROCESS = re.compile(r"\*\* Graphics info for pid ([1-9][0-9]{0,9}) \[([^\]\r\n]+)\] \*\*")
_MARKER = "---PROFILEDATA---"
_REQUIRED = frozenset(("Flags", "IntendedVsync", "FrameCompleted"))
_MAX = (1 << 63) - 1


@dataclass(frozen=True)
class Frame:
    flags: int
    intended: int
    completed: int
    deadline: int


def _fields(line):
    parts = line.strip().removesuffix(",").split(",")
    return tuple(part.strip() for part in parts)


def _table(lines):
    if not lines:
        raise ValueError("Missing frame header")
    columns = _fields(lines[0])
    if not _REQUIRED.issubset(columns) or len(set(columns)) != len(columns) or "" in columns:
        raise ValueError("Unknown HWUI columns")
    index = {k: i for i, k in enumerate(columns)}
    records = {}
    for text in lines[1:]:
        row = _fields(text)
        if len(row) != len(columns) or not all(re.fullmatch(r"-?[0-9]{1,19}", s) for s in row):
            raise ValueError("Invalid HWUI record")
        values = tuple(map(int, row))
        if any(x < -1-_MAX or x > _MAX for x in values):
            raise ValueError("Invalid integer range")
        frame = Frame(*(values[index[k]] if k in index else 0 for k in
                        ("Flags", "IntendedVsync", "FrameCompleted", "FrameDeadline")))
        if frame.flags < 0 or not 0 < frame.intended < _MAX:
            raise ValueError("Invalid HWUI origin")
        if frame.intended in records and records[frame.intended] != frame:
            raise ValueError("Ambiguous frame identity")
        records[frame.intended] = frame
    return columns, records


def parse(text, process, windows):
    """Require a unique, exact process and window, never a substring match."""
    if not isinstance(text, str) or not text or len(text) > 8 * 1024 * 1024:
        raise ValueError("Missing or excessive Android output")
    if not isinstance(process, str) or not process or isinstance(windows, (str,bytes)):
        raise ValueError("Expected process and window selectors")
    names = frozenset(windows)
    if not names or not all(isinstance(name, str) and name for name in names):
        raise ValueError("Invalid window name set")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    sections = [i for i,s in enumerate(lines) if s.startswith("** Graphics info for pid ")]
    processes = []
    for start, end in zip(sections, sections[1:]+[len(lines)]):
        found = _PROCESS.fullmatch(lines[start])
        if not found:
            raise ValueError("Malformed Android process header")
        if found[2] == process:
            processes.append((int(found[1]),lines[start+1:end]))
    if len(processes) != 1:
        raise ValueError("Expected one matching application process")
    pid, section = processes[0]
    blocks = [i for i,s in enumerate(section) if s.startswith("Window:")]
    windows = []
    for start,end in zip(blocks,blocks[1:]+[len(section)]):
        name = section[start][len("Window:"):].strip()
        if name in names:
            windows.append((name,section[start+1:end]))
    if len(windows) != 1:
        raise ValueError("Expected one matching application window")
    name, block = windows[0]
    markers = [i for i,s in enumerate(block) if s == _MARKER]
    if len(markers) != 2:
        raise ValueError("Incomplete window frame block")
    columns, records = _table(block[markers[0]+1:markers[1]])
    return (pid, name, columns), records


class WindowTimings:
    """Count each observed completion once, including a later finalization.

    Exclude every frame started by the first snapshot, even a pending one.
    The cursor describes the last seen intended start. A missing overlap is
    observable, but the number of unseen frames is unknown.
    """
    def __init__(self, text, process, windows):
        if isinstance(windows, (str,bytes)):
            raise ValueError("Expected window names")
        self.process = process
        self.windows = tuple(windows)
        self._identity, records = parse(text, self.process, self.windows)
        self._high = max(records, default=0)
        self._previous = set(records)
        self._pending = set()
        self._durations = []
        self._flagged = self._invalid = self._overwritten = 0
        self._deadlines = self._late = self._gaps = self._polls = 0

    def feed(self, text):
        identity, records = parse(text, self.process, self.windows)
        if identity != self._identity:
            raise ValueError("Window, process or frame schema changed")
        high = max(records, default=0)
        if high < self._high:
            raise ValueError("Frame buffer reset during measurement")
        if self._previous and self._previous.isdisjoint(records):
            self._gaps += 1
        self._overwritten += len(self._pending.difference(records))
        pending = set()
        for key, f in records.items():
            if key <= self._high and key not in self._pending:
                continue
            if f.flags:
                self._flagged += 1
            elif f.completed in (0, _MAX):
                pending.add(key)
            elif f.completed <= key:
                self._invalid += 1
            else:
                self._durations.append(f.completed - key)
                if key < f.deadline < _MAX:
                    self._deadlines += 1
                    self._late += int(f.completed > f.deadline)
        self._high = high
        self._previous = set(records)
        self._pending = pending
        self._polls += 1

    def summary(self):
        samples = sorted(self._durations)
        n = len(samples)
        def ms(value):
            return round(value / 1_000_000, 4)
        return dict(
            count=n, snapshots=self._polls, nonoverlap=self._gaps,
            p50ms=ms(median(samples)) if n else None,
            p95ms=ms(samples[ceil(n*.95)-1]) if n else None,
            worstMs=ms(samples[-1]) if n else None,
            over60Hz=sum(x*60 > 1_000_000_000 for x in samples),
            over30Hz=sum(x*30 > 1_000_000_000 for x in samples),
            deadlines=self._deadlines, afterDeadline=self._late,
            flagged=self._flagged, invalid=self._invalid,
            pending=len(self._pending), lostPending=self._overwritten)
