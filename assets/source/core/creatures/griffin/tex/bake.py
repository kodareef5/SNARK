"""Make the griffin's close mesh and bake its atlas from the kit.

    python tex/bake.py KIT.glb SCAN-2M.glb [--scratch DIR] [--from envelope|low|charts|pack|bake|paint]

Writes low0.npz beside asset.ts and the pictures in tex/. A later stage reads what the earlier ones left in the scratch
folder, so `--from paint` repaints the masks without baking again.
"""
import argparse
from pathlib import Path
import subprocess
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from kit import read_kit, read_scan  # noqa: E402
from low import close_mesh, face_parts  # noqa: E402

STAGES = ['envelope', 'low', 'charts', 'pack', 'bake', 'paint']
SIDE = 2048
# Texels each part gets for its size, against the rest: what is looked at from nearest gets most.
TEXELS = {'head': 1.8, 'feet': 1.5, 'fore': 1.5, 'hind': .9}


def blender(script, *words):
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '-noaudio', '--python-exit-code', '1',
                    '--python', str(script), '--', *map(str, words)], check=True, capture_output=True)


def envelope_stage(args):
    blender(HERE / 'envelope.py', args.kit, args.scratch / 'envelope.npz')


def low_stage(args):
    kit = read_kit(args.kit)
    with np.load(args.scratch / 'envelope.npz') as envelope:
        low = close_mesh(kit, envelope)
    np.savez_compressed(args.scratch / 'low.npz', **low)
    print(f"low: the kit's {kit['source_vertices']} vertices are {len(kit['points'])} points and {len(kit['tri'])} "
          f"triangles; the close mesh has {len(low['points'])} points and {len(low['tri'])} triangles", flush=True)


def charts_stage(args):
    from unwrap import charts
    with np.load(args.scratch / 'low.npz') as data:
        low = dict(data)
    made = charts(low['points'], low['tri'], face_parts(low, list(TEXELS)))
    chart = np.zeros(len(low['tri']), 'i4')
    flat = np.zeros((len(low['tri']), 3, 2))
    for k, (ids, uv) in enumerate(made):
        chart[ids], flat[ids] = k, uv
    np.savez_compressed(args.scratch / 'charts.npz', chart=chart, flat=flat)


def pack_stage(args):
    from unwrap import layout
    with np.load(args.scratch / 'low.npz') as data, np.load(args.scratch / 'charts.npz') as cut:
        low, chart, flat = dict(data), cut['chart'], cut['flat']
    made = [(ids, flat[ids]) for ids in (np.flatnonzero(chart == k) for k in range(chart.max() + 1))]
    uv, density, charts = layout(low['points'], low['tri'], made, face_parts(low, list(TEXELS)),
                                 np.array([1, *TEXELS.values()]), SIDE)
    corners = np.column_stack([low['tri'].ravel(), np.rint(uv.reshape(-1, 2) * 65535).astype('i8')])
    vertices = len(np.unique(corners, axis=0))
    print(f"unwrap: {len(charts)} islands, {vertices} vertices on {len(low['points'])} points "
          f"({vertices / len(low['points']):.3f} a point)", flush=True)
    # Blender's rows run up the picture.
    uv[..., 1] = 1 - uv[..., 1]
    np.savez_compressed(args.asset / 'low0.npz', **low, uv=uv, chart=chart, density=density)


def bake_stage(args):
    from transfer import bake
    blender(HERE.parents[1] / 'scan_refit' / 'bake_frames.py', args.asset / 'low0.npz', args.scratch / 'frames.npz')
    with np.load(args.asset / 'low0.npz') as low, np.load(args.scratch / 'frames.npz') as frames:
        baked = bake(low, frames, read_scan(args.scan), SIDE)
    np.savez(args.scratch / 'baked.npz', **baked)


def paint_stage(args):
    from paint import paint
    with np.load(args.asset / 'low0.npz') as low, np.load(args.scratch / 'baked.npz') as baked:
        paint(dict(low), dict(baked), args.asset / 'tex', args.scratch, normal=not args.no_steps)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('kit', type=Path)
    parser.add_argument('scan', type=Path)
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-griffin'))
    parser.add_argument('--asset', type=Path, default=HERE.parent, help='where low0.npz and tex/ are written')
    parser.add_argument('--from', dest='start', choices=STAGES, default=STAGES[0])
    parser.add_argument('--only', action='store_true', help='run the one stage and stop')
    parser.add_argument('--no-steps', action='store_true', help='leave the normal map\'s conditioned steps as they are')
    args = parser.parse_args()
    args.scratch.mkdir(parents=True, exist_ok=True)
    stages = {'envelope': envelope_stage, 'low': low_stage, 'charts': charts_stage, 'pack': pack_stage, 'bake': bake_stage, 'paint': paint_stage}
    for stage in STAGES[STAGES.index(args.start):]:
        stages[stage](args)
        if args.only:
            break


if __name__ == '__main__':
    main()
