"""Carry a 121-input city-player actor into the wide layout, the new inputs read as nothing: widen.py IN OUT"""
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from net import layout_hash  # noqa: E402

NARROW = 121
NEW = [["gate", 8], ["nextGoal", 6], ["reach", 2], ["lastAction", 8], ["other", 8]]


def widen(actor, inputs):
    """`inputs` is the narrow layout's input groups."""
    if actor["sizes"][0] != NARROW:
        raise ValueError("expected a 121-input city player")
    extra = sum(n for _, n in NEW)
    wide = dict(actor)
    rows, cols = actor["sizes"][1], NARROW
    w = actor["weights"][0]
    wide["weights"] = [[v for r in range(rows) for v in w[r * cols:(r + 1) * cols] + [0.] * extra]] + actor["weights"][1:]
    wide["sizes"] = [NARROW + extra] + actor["sizes"][1:]
    wide["mean"] = actor["mean"] + [0.] * extra
    wide["scale"] = actor["scale"] + [1.] * extra
    wide["hash"] = layout_hash(actor["layout"], inputs + NEW, [["moveX", 1], ["moveZ", 1], ["yawRate", 1], ["pitchRate", 1], ["jumpSprint", 4]])
    return wide


if __name__ == "__main__":
    src = Path(sys.argv[1])
    raw = src.read_bytes()
    actor = json.loads(gzip.decompress(raw) if src.suffix == ".gz" else raw)
    narrow = [["destination", 6], ["body", 17], ["heights", 25], ["clearance", 8], ["farDestination", 4], ["fastVelocity", 3],
              ["streetHeights", 35], ["streetClearance", 16], ["destinationSurface", 5], ["verticalClearance", 2]]
    Path(sys.argv[2]).write_text(json.dumps(widen(actor, narrow)))
