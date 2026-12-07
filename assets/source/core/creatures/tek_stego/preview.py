"""Bake the review atlas from the corrected scan on its measured standing surface."""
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


def preview(corrected, scratch):
    exterior = scratch / 'exterior.npz'
    frames = scratch / 'standing-frames.npz'
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                    '--python', str(TOOLKIT / 'bake_frames.py'), '--', str(exterior), str(frames)], check=True)
    scan = read_glb(corrected / 'tek_stego_plates.glb')
    high = High(np.load(corrected / 'corrected.npz'), scan, json.loads((HERE / 'paint.json').read_text()), source_apertures=True)
    low = dict(np.load(exterior))
    # A shared plate chart is painted once, on the donor with the largest visible casting.
    recipes = json.loads((HERE / 'plates.json').read_text())['plates']
    for donor in {r['source'] for r in recipes}:
        instances = [i for i, r in enumerate(recipes) if r['source'] == donor]
        primary = max(instances, key=lambda i: np.prod(recipes[i]['scale']))
        for i in set(instances) - {primary}:
            low['flank'][low['face_plate'] == i] = 2
    low['bones'] = []
    low['joints'] = np.zeros((len(low['points']), 1), 'u1')
    bake(HERE, high, low, dict(np.load(frames)), 'preview', scratch)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('corrected', type=Path)
    parser.add_argument('scratch', type=Path)
    args = parser.parse_args()
    preview(args.corrected, args.scratch)
