"""Fit the game's hit and contact capsules to the weighted surface in metres."""
import json
import sys
from pathlib import Path
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from plan import BONES


def capsule(name, skin, start, end):
    if name.startswith(('toes_', 'manus_')):
        wide = name.startswith('toes_')
        axis = 0 if wide else 2
        span = np.quantile(skin[:, axis], [.03, .97])
        width = np.quantile(skin[:, 0], [.025, .975])
        radius = (span[1] - span[0]) * .28 if wide else (width[1] - width[0]) * .5
        centre = np.median(skin, axis=0)
        centre[0] = width.mean()
        centre[1] = np.quantile(skin[:, 1], .02) + radius
        endpoints = np.tile(centre, (2, 1))
        endpoints[:, axis] = span + [radius * .6, -radius * .6]
        return endpoints[0] - start, endpoints[1] - start, radius
    direction = end - start
    direction /= np.linalg.norm(direction)
    centre = (np.quantile(skin, .05, axis=0) + np.quantile(skin, .95, axis=0)) / 2
    along = (skin - centre) @ direction
    radial = skin - centre - along[:, None] * direction
    radius = np.quantile(np.linalg.norm(radial, axis=1), .73)
    axial = name in ('pelvis', 'chest', 'neck_1', 'neck_2') or name.startswith('tail_')
    if axial:
        # The deep ribs and dorsal ridge carry little weight when the flank meets the ground.
        radius = np.quantile(np.abs(skin[:, 0]), .95)
    lo, hi = np.quantile(along, [.025, .975])
    inset = min(radius * .42, (hi - lo) * .35)
    a = centre + (lo + inset) * direction - start
    b = centre + (hi - inset) * direction - start
    return a, b, radius


def build():
    with np.load(HERE.parent / 'skin.npz') as surface:
        points = surface['points']
        names = list(surface['bones'])
        owner = surface['joints'][np.arange(len(points)), surface['weights'].argmax(axis=1)]
    zones = []
    for name, _, start, end in BONES:
        side = name[-1] if name.endswith(('_l', '_r')) else None
        segment = name[:-2] if side else name
        if side:
            left = points[owner == names.index(segment + '_l')]
            right = points[owner == names.index(segment + '_r')]
            skin = np.concatenate([left, right * [-1, 1, 1]]) * ([1, 1, 1] if side == 'l' else [-1, 1, 1])
            category = {'toes': 'foot', 'manus': 'hand', 'forearm': 'arm', 'upper_arm': 'arm'}.get(segment, 'leg')
            zone = category + side.upper()
        else:
            skin = points[owner == names.index(name)]
            zone = 'head' if name in ('skull', 'jaw', 'crest_root', 'crest_tip') else 'torso'
        if name == 'skull':
            skin = skin[(skin[:, 2] > start[2] - .10) & (skin[:, 1] < start[1] + .44)]
        if name == 'neck_2':
            # The source head group includes the skin over the last neck joint.
            neck = points[owner == names.index('skull')]
            skin = np.concatenate([skin, neck[(neck[:, 2] < end[2]) & (neck[:, 1] < end[1])]])
        a, b, radius = capsule(name, skin, np.array(start), np.array(end))
        zones.append(dict(zone=zone, on=name, a=a.round(3).tolist(), b=b.round(3).tolist(), radius=round(float(radius), 3), covers=[name]))
    lines = [json.dumps(z, separators=(', ', ': ')) for z in zones]
    (HERE / 'zones.json').write_text('[\n' + ',\n'.join('  ' + line for line in lines) + '\n]\n')


if __name__ == '__main__':
    build()
