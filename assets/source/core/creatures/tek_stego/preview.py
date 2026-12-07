"""Bake the shipped Stego mesh (low0.npz) from the fitted high surface: preview.py CORRECTED SCRATCH [--quality final]."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
TOOLKIT = HERE.parent / 'scan_refit'
sys.path.insert(0, str(TOOLKIT))
from bake import High, bake
from source import read_glb


def preview(corrected, scratch, quality):
    low_path = HERE / 'low0.npz'
    frames = scratch / 'frames.npz'
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                    '--python', str(TOOLKIT / 'bake_frames.py'), '--', str(low_path), str(frames)], check=True)
    # The fitted high keeps the corrected scan's vertices, so the scan's colours and parts index it directly.
    scan = read_glb(corrected / 'tek_stego_plates.glb')
    high = High(np.load(scratch / 'high.npz'), scan, json.loads((HERE / 'paint.json').read_text()), source_apertures=True)
    low = dict(np.load(low_path))
    # A shared plate chart is painted once, on the donor with the largest visible casting.
    plates = low['face_plate'][:len(low['flank'])]
    recipes = json.loads((HERE / 'plates.json').read_text())['plates']
    for donor in {r['source'] for r in recipes}:
        instances = [i for i, r in enumerate(recipes) if r['source'] == donor]
        primary = max(instances, key=lambda i: np.prod(recipes[i]['scale']))
        for i in set(instances) - {primary}:
            low['flank'][plates == i] = 2
    bake(HERE, high, low, dict(np.load(frames)), quality, scratch)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('corrected', type=Path)
    parser.add_argument('scratch', type=Path)
    parser.add_argument('--quality', choices=['preview', 'final'], default='preview')
    args = parser.parse_args()
    preview(args.corrected, args.scratch, args.quality)
