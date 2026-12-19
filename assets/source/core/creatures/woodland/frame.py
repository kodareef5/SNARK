"""Common dimensions for skinning, projection and ground contacts."""
import sys
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[5]
NAME = sys.argv[-1]
if NAME.endswith('job.json'):
    import json
    NAME = Path(json.loads(Path(NAME).read_text())['folder']).name
SCALE, OFFSET, VOXEL, COUNT, SIZE = {
    'direbear': (3.5, .03, .012, 10200, 2048),
    'direwolf': (3.15, .025, .0095, 8600, 2048),
    'dimetrodon': (2.85, -.025, .0075, 6400, 1024),
}[NAME]
HERE = Path(__file__).resolve().parents[1]/NAME
OUT = ROOT/'var'/NAME
OUT.mkdir(parents=True, exist_ok=True)


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return (points + [0, 0, OFFSET])*SCALE
