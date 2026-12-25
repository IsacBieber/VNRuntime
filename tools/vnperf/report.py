"""Single-file offline viewer. Data is escaped and no network capability is used."""

import json
import os
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent


def standalone(report, assets=HERE):
    """Rebuild deterministically, optionally using a saved copy of the viewer files."""

    def get(name):
        return (assets / name).read_text(encoding="utf-8")

    raw = json.dumps(report, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    raw = raw.replace("&", r"\u0026").replace("<", r"\u003c").replace(">", r"\u003e")
    html = (
        get("report.html")
        .replace("/* CSS */", get("viewer.css"))
        .replace("/* SCRIPT */", get("viewer.js"))
    )
    if html.count("/* PAYLOAD */") != 1:
        raise ValueError("Invalid report template")
    return html.replace("/* PAYLOAD */", raw)


def write_atomic(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_symlink():
        raise ValueError("Symlink output")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as f:
        f.write(text)
    try:
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def save_report(folder, report):
    html = standalone(report)
    write_atomic(
        folder / "result.json", json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    )
    write_atomic(folder / "index.html", html)
    return folder / "index.html"
