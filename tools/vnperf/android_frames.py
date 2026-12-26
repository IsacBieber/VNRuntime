"""Offline helpers for per-layer Android presentation statistics.

No device access. The caller supplies the allowed package identifiers, a
layer listing and a function returning (refresh_period_ns, timestamps_ns).
Raw layer names belong to the caller and are never part of a summary.
"""
import math
import re
from time import sleep

MAX_TIME = (1 << 63) - 1
_PACKAGE = re.compile(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+")
_VIEW = re.compile(
    r"(?<![A-Za-z0-9_])SurfaceView(?:\s*[-\[({:]\s*|\s+)"
    r"([A-Za-z][A-Za-z0-9_.]*)(?=[/\s\]})#:']|$)"
)
_WORD = re.compile(r"[A-Za-z0-9_.]+")


class SurfaceTargets:
    """Resolve complete app IDs only. A package may be a prefix of another."""

    def __init__(self, packages):
        if isinstance(packages, (str, bytes)):
            raise ValueError("Expected a collection of packages")
        self.packages = frozenset(packages)
        if not self.packages or not all(
            isinstance(p, str) and len(p) <= 255 and _PACKAGE.fullmatch(p) for p in self.packages
        ):
            raise ValueError("Invalid package list")

    def owner(self, name):
        if not isinstance(name, str) or len(name) > 400 or re.search(r"[\x00-\x1f\x7f]", name):
            return None
        matches = _VIEW.findall(name)
        if len(matches) != 1 or matches[0] not in self.packages:
            return None
        ids = self.packages.intersection(_WORD.findall(name))
        return matches[0] if len(ids) == 1 else None

    def layers(self, listing):
        return list(dict.fromkeys(s for s in listing.splitlines() if self.owner(s)))


def active_layer(names, query, wait=sleep):
    """Look for new presentations. Do not select the first item of a listing.

    When inactive surfaces linger, observe for a second interval. Never merge
    timestamps from different owners, layers, missed polls or past sessions.
    """
    names = list(dict.fromkeys(names))
    if not 0 < len(names) <= 12:
        raise RuntimeError("找不到目标游戏图层，或候选图层过多。")
    start = {}
    for name in names:
        period, times = query(name)
        start[name] = max(times, default=0) if period else None
    candidate = None
    for _ in range(6):
        wait(0.48)
        fresh = []
        for name in names:
            period, times = query(name)
            if not period:
                start[name] = None
                continue
            stamp = max(times, default=0)
            if start[name] is not None and stamp > start[name]:
                fresh.append((name, times))
            if start[name] is None or stamp > start[name]:
                start[name] = stamp
        if len(fresh) > 1 or (candidate and fresh and fresh[0][0] != candidate):
            raise RuntimeError("发现多个正在更新的游戏图层，未合并不同来源。")
        if fresh:
            if len(names) == 1 or candidate:
                return fresh[0]
            candidate = fresh[0][0]
    raise RuntimeError("未找到持续呈现的目标图层。请在翻页或打开菜单时重试。")


def parse_latency(text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines or not re.fullmatch("[0-9]{6,10}", lines[0]):
        return None, []
    period = int(lines[0])
    if not 1000000 <= period <= 100000000:
        return None, []
    stamps = set()
    for row in lines[1:]:
        parts = row.split()
        if len(parts) != 3 or not all(re.fullmatch(r"-?[0-9]{1,19}", v) for v in parts):
            continue
        _, actual, _ = map(int, parts)
        if 0 < actual < MAX_TIME:
            stamps.add(actual)
    return period, sorted(stamps)


def mem_mib(text):
    total = re.search(r"\bTOTAL\s+PSS:\s*([0-9][0-9,]{0,23})(?![0-9,])", text)
    if not total:
        total = re.search(r"^\s*TOTAL\s+([0-9][0-9,]{0,23})\s+", text, re.M)
    if total and re.fullmatch(r"[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+", total[1]):
        return round(int(total[1].replace(",", "")) / 1024, 2)
    return None


def q(v, f):
    return round(sorted(v)[max(0, math.ceil(len(v) * f) - 1)], 3) if v else None


class Window:
    def __init__(self, starting):
        self.latest = max(starting, default=0)
        self.last = None
        self.holes = 0
        self.count = 0
        self.lost = 0
        self.gaps = []
        self.origin = None
        self.ends = []
        self.periods = set()

    def feed(self, period, times):
        if not period or not times:
            self.lost += 1
            self.last = None
            return
        self.periods.add(round(period / 1e6, 3))
        fresh = [t for t in times if t > self.latest]
        if not fresh:
            return
        if self.latest and self.latest not in times:
            # A polling gap may have overwritten older history. Do not connect
            # two unrelated slices or pretend we saw every refresh.
            self.holes += 1
            self.last = None
        for t in fresh:
            if self.origin is None:
                self.origin = t
            if self.last is not None:
                self.gaps.append(round((t - self.last) / 1e6, 6))
                self.ends.append(round((t - self.origin) / 1e6, 6))
            self.count += 1
            self.last = t
        self.latest = fresh[-1]

    def summary(self):
        short = [x for x in self.gaps if x <= 250]
        if len(short) < 12:
            raise RuntimeError("有效的连续呈现间隔不足 12 个。请在正文或切换菜单时采样。")
        return dict(
            presented=self.count,
            missing=self.lost,
            discontinuous=self.holes,
            period=sorted(self.periods),
            intervals=len(self.gaps),
            active=len(short),
            long=len(self.gaps) - len(short),
            allP95=q(self.gaps, 0.95),
            allMax=max(self.gaps),
            p50=q(short, 0.5),
            p95=q(short, 0.95),
            p99=q(short, 0.99),
            over33=sum(d > 1000 / 30 for d in short),
            over50=sum(d > 50 for d in short),
            intervalMs=self.gaps,
            endOffsetMs=self.ends,
        )
