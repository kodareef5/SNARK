"""Compare the source pigment and the unlit, default-dyed game pigment at the same surface points."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bake import High, dot, interp, sample, unit
from bake_paint import linear, reference_colours, regions, srgb
from source import read_glb


def material_info(folder):
    program = """
      import {defaultPalette} from './shared/pack/palette.ts';
      import {describe} from './tools/art/materials.ts';
      const name = process.argv[1], dir = 'assets/source/core/creatures/' + name;
      const s = (await import('./' + dir + '/asset.ts')).default;
      const d = describe({id:'core:'+name+'/body',name:'body',dir,spec:s.materials.body},
        s.budgets.texture.top, defaultPalette(), s.budgets.texture.layer);
      console.log(JSON.stringify([d.material.grey,s.regions.map(r=>r.name),Object.fromEntries(d.textures.map(t=>[t.role,t.top]))]));
    """
    return json.loads(subprocess.check_output(['bun', '-e', program, folder.name], cwd=folder.parents[4], text=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    parser.add_argument('--previous', type=Path, help='previous maps and pack on the same low triangles')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    grey, names, tops = material_info(folder)
    low = np.load(folder / 'low0.npz')
    plan = json.loads((folder / 'landmarks.json').read_text())
    source = read_glb(args.scan_dir / plan['source'])
    high = High(np.load(args.scratch / 'high.npz'), source, json.loads((folder / 'paint.json').read_text()), 'flank' in low)
    faces = low['tri'][:int(low['exterior_count'])]
    target, corners, _ = high.target(low, np.load(args.scratch / 'frames.npz'))
    coords = target[faces]
    area = np.linalg.norm(np.cross(coords[:, 1] - coords[:, 0], coords[:, 2] - coords[:, 0]), axis=1).astype(float)
    rng = np.random.default_rng(401)
    pick = rng.choice(len(faces), 196608, p=area / area.sum())
    a, b = rng.random((2, len(pick)))
    root = np.sqrt(a)
    weights = np.column_stack([1 - root, root * (1 - b), root * b]).astype('f4')
    points = interp(coords[pick], weights)
    normals = unit(interp(corners[pick], weights))
    ids, bary = high.project(points, normals)
    source_uv = interp(high.uv[ids], bary)
    source_colour = sample(high.images['base'], source_uv)
    part = regions(source_colour, sample(high.images['packed'], source_uv), dot(high.crystal[ids], bary) > .5).argmax(1)
    def texture(path, uv, role, top):
        im = Image.open(path / 'tex' / f'body_{role}.png').convert('RGB')
        if im.width != top:
            im = im.resize((top, top), Image.Resampling.BOX)
        return sample(np.asarray(im), uv)
    palette = reference_colours(folder)
    def colours(path, archive, native_grey, sides):
        uv = interp(archive['uv'][pick], weights)
        uv[:, 1] = 1 - uv[:, 1]
        base = texture(path, uv, 'base', sides['base'])
        masks = np.column_stack([texture(path, uv, k, sides[k]) for k in ('mask', 'mask2')])
        return base, srgb(linear(base) * (1 - masks.sum(1, keepdims=True) + masks @ palette / native_grey))
    base, game_colour = colours(folder, low, grey, tops)
    def stat(value, mask):
        vals = value[mask] * 255
        triplet = lambda t: '/'.join(f'{v:.1f}' for v in t)
        return f'{triplet(vals.mean(0))} ± {triplet(vals.std(0))}'
    print(f'{len(pick):,} area-weighted points on both exterior flanks. Seed 401. Grey {grey:.4f}.')
    print('Values are mean R/G/B ± population standard deviation, in sRGB bytes.')
    print('The scan column samples its 4096 JPEG at the ray hit. The game column samples the baked base and masks with the default dyes and no lighting.')
    print('The scan pigment sets the region. Paired body panels share an average of the two flanks.\n')
    print('Region | samples | scan | game | stored base')
    for i, name in enumerate(names):
        mask = part == i
        print(f'{name} | {mask.sum()} | {stat(source_colour, mask)} | {stat(game_colour, mask)} | {stat(base, mask)}')
    print(f'Whole surface | {len(part)} | {stat(source_colour, slice(None))} | {stat(game_colour, slice(None))} | {stat(base, slice(None))}')
    if args.previous:
        script = """
          import {parsePack} from './shared/pack/pack.ts';
          const {header} = parsePack(new Uint8Array(await Bun.file(process.argv[1]).arrayBuffer()));
          console.log(JSON.stringify([header.materials[0].grey,Object.fromEntries(header.textures.map(t=>[t.role,t.top]))]));
        """
        old_grey, sides = json.loads(subprocess.check_output(['bun', '-e', script, str(args.previous / (folder.name + '.snpk'))],
                                                            cwd=folder.parents[4], text=True))
        previous_low = np.load(args.previous / 'low0.npz')
        if not np.array_equal(previous_low['tri'][:len(faces)], faces):
            raise ValueError('A point-by-point map comparison needs both versions on the same exterior triangles')
        _, old = colours(args.previous, previous_low, old_grey, sides)
        print('\nMean absolute matched RGB error, sRGB bytes per channel. Before and revised use the same surface samples.')
        for label, choose in [('Body', (points[:, 2] < 1) & (points[:, 1] > 1)),
                              ('Jaw', (points[:, 2] > 2.9) & (points[:, 1] < 1.7)),
                              ('Whole surface', slice(None))]:
            errors = [np.abs(image[choose] - source_colour[choose]).mean() * 255 for image in (old, game_colour)]
            print(f'{label} | {errors[0]:.2f} before | {errors[1]:.2f} revised')


if __name__ == '__main__':
    main()
