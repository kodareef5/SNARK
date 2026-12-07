"""Bake the shipped Stego mesh (low0.npz) from the fitted high surface: preview.py CORRECTED SCRATCH [--quality final].

SCRATCH holds the high.npz that relayout.py wrote beside the installed low0.npz.
"""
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
    scan = read_glb(corrected / 'tek_stego_plates.glb')
    fitted = np.load(scratch / 'high.npz')
    # A re-laid high moves and copies plates; its scan follows it, vertex for vertex.
    source = fitted['vertex_source']
    scan = dict(scan, points=fitted['scan'], normals=fitted['scan_normals'], uv=scan['uv'][source], tri=fitted['tri'])
    high = High(fitted, scan, json.loads((HERE / 'paint.json').read_text()), source_apertures=True)
    low = dict(np.load(low_path))
    # A shared plate chart is painted once, on the donor with the largest visible casting.
    plates = low['face_plate'][:len(low['flank'])]
    recipes = json.loads((HERE / 'layout.json').read_text())['plates']
    for donor in {r['donor'] for r in recipes}:
        instances = [i for i, r in enumerate(recipes) if r['donor'] == donor]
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
