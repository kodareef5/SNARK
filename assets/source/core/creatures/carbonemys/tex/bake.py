"""Usage: python tex/bake.py Carbonemys_LOD00.glb 'Carbonemys - Sculpt Rig.glb'."""

import argparse
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np

from atlas_source import write
from paint import Source
from sculpt_transfer import bake
from unwrap import layout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lod00', type=Path)
    parser.add_argument('sculpt', type=Path)
    args = parser.parse_args()
    folder = Path(__file__).resolve().parent
    low = Source(args.lod00)
    charts = layout(low)
    write(folder.parent / 'source.glb', low, charts)
    with TemporaryDirectory() as tmp:
        frames = Path(tmp) / 'frames.npz'
        subprocess.run(
            [
                'blender',
                '--background',
                '--python-exit-code',
                '1',
                '--python',
                str(folder / 'bake_frames.py'),
                '--',
                str(frames),
            ],
            check=True,
        )
        bake(low, Source(args.sculpt), charts, np.load(frames), folder)


if __name__ == '__main__':
    main()
