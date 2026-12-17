"""Rebuild the unrigged pit bull and its review sheets from the raw sculpt."""

import argparse
from pathlib import Path
import subprocess
import sys

from frame import FLOOR, ORIGIN, SCALE, YAW
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT / 'var/pitbull'


def run(*command):
    subprocess.run([str(x) for x in command],cwd=ROOT,check=True)


def blender(script, *args, blend=None):
    start = [blend] if blend else ['--factory-startup']
    run('blender','-b',*start,'-t','4','--python-exit-code','1','--python',HERE / script,'--',*args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--phase1',action='store_true',help='Only place the sculpt and draw the grid')
    args = parser.parse_args()
    OUT.mkdir(parents=True,exist_ok=True)
    blender('retopo.py','proxy')
    run(sys.executable,HERE / 'review.py','frame')
    (OUT / 'PHASE1-DONE').write_text(
        f'Origin in raw glTF units {ORIGIN.tolist()}. Floor y={FLOOR:g}. '
        f'Yaw {np.rad2deg(YAW):g} degrees. Scale {SCALE:.9f} metres/unit.\n'
        'The paw centres set the heading. The mid-rib walls set x=0. '
        'The .589-unit scapular ridge reaches .50 m. Blender forward is -Y and up is +Z.\n')
    if args.phase1:
        return
    run(sys.executable,HERE / 'volume.py')
    for stage in ('quad','joints','complete'):
        blender('retopo.py',stage)
    blender('review_mesh.py',blend=OUT / 'retopo.blend')
    blender('fit_metrics.py','after',blend=OUT / 'retopo.blend')
    run(sys.executable,HERE / 'tex/unwrap.py')
    run(sys.executable,HERE / 'tex/bake.py')
    run(sys.executable,HERE / 'tex/overlays.py')
    run('bun',HERE / 'tex/measure.ts',sys.executable)
    run('bun',HERE / 'tex/measure_layer.ts',sys.executable)
    run(sys.executable,HERE / 'review_layers.py')
    run(sys.executable,HERE / 'review.py','final')
    run(sys.executable,HERE / 'tex/flank.py')
    from report import write
    write()


if __name__ == '__main__':
    main()
