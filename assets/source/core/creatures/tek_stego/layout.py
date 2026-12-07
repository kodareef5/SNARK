"""Write layout.json: two mirrored rows of plates, spread over the trunk so a seat stands between them.

layout.py SURFACE_JSON LAYOUT_JSON [knobs.json], where SURFACE_JSON is build_plates.py's surface.json.
One row runs from the neck tip to the tail; the other is its mirror image. Each plate's inner face keeps a set distance
from the midline over the trunk and closes in along the neck and tail as they narrow.
"""
import json
import math
import sys
from pathlib import Path

old = json.loads(Path(sys.argv[1]).read_text())['sources']
knobs = json.loads(Path(sys.argv[3]).read_text()) if len(sys.argv) > 3 else {}
K = dict(
    mid=0.0497, seatDepth=0.035, start=2.80, gap=0.03, lean=8,
    # The inner faces stand `inner` from the midline between trunk[0] and trunk[1], and `tip` at neck[1] and tail[1].
    inner=0.30, tip=0.015, trunk=[1.25, -0.75], neck=[1.25, 2.75], tail=[-0.75, -3.6],
    # On the steep neck and tail a plate stands part way from the slope's normal towards vertical.
    upright=[[2.0, 0.5], [1.0, 0.2], [-1.6, 0.2], [-2.6, 0.35]],
    # Donor and scale (thickness, height, length) from the neck tip back; they rise to the tallest over the hips.
    row=[[0, [1.5, 1.8, 1.4]], [1, [1.1, 1.35, 1.1]], [2, [0.95, 1.2, 1.05]], [3, [0.85, 1.1, 0.95]], [3, [0.8, 1.15, 1.05]],
         [4, [0.7, 0.88, 0.8]], [5, [0.7, 1.12, 0.85]], [5, [0.7, 1.28, 0.85]], [6, [0.75, 1.3, 0.9]], [7, [0.85, 1.3, 1.0]],
         [8, [0.9, 1.25, 1.0]], [8, [0.85, 1.05, 0.9]], [9, [1.0, 1.5, 1.1]], [9, [0.9, 1.3, 1.0]]],
    # Plates whose bases fall between these heights ride the seat's bone, so the straps tied round them hold.
    tied=[0.9, -0.6])
K.update(knobs)
base = {s['id']: s['baseLengthM'] for s in old}
thick = {s['id']: s['thicknessM'] for s in old}


def ease(t):
    t = min(1., max(0., t))
    return .5 - .5 * math.cos(math.pi * t)


def inner(z):
    """How far the plates' inner faces stand from the midline at z."""
    if z > K['trunk'][0]:
        t = ease((z - K['neck'][0]) / (K['neck'][1] - K['neck'][0]))
    elif z < K['trunk'][1]:
        t = ease((K['tail'][0] - z) / (K['tail'][0] - K['tail'][1]))
    else:
        t = 0.
    return K['inner'] + (K['tip'] - K['inner']) * t


def upright(z):
    points = sorted(K['upright'])
    if z <= points[0][0]:
        return points[0][1]
    for (z0, u0), (z1, u1) in zip(points, points[1:]):
        if z <= z1:
            return u0 + (u1 - u0) * (z - z0) / (z1 - z0)
    return points[-1][1]


row, edge = [], K['start']
for donor, scale in K['row']:
    length = base[donor] * scale[2]
    row.append((donor, edge - length / 2, scale))
    edge -= length + K['gap']

# Standing heads of the spine: a plate rides the bone whose segment holds its base.
SPINE = [('neck_3', 2.55), ('neck_2', 2.19), ('neck_1', 1.77), ('chest', .94), ('spine', .15), ('pelvis', -.95),
         ('tail_1', -1.61), ('tail_2', -2.21), ('tail_3', -2.82), ('tail_4', -3.44), ('tail_5', -4.04), ('tail_6', -9)]
NATIVE = {'left': ['plate_00', 'plate_03', 'plate_05', 'plate_07', 'plate_09', 'plate_11', 'plate_13', 'plate_15'],
          'right': ['plate_01', 'plate_02', 'plate_04', 'plate_06', 'plate_08', 'plate_10', 'plate_12', 'plate_14']}
n = len(row)
picks = sorted({round(i * (n - 1) / 7) for i in range(8)})
assert len(picks) == 8, picks
extra = iter(f'plate_{i}' for i in range(16, 16 + 2 * n))

layout = []
for k, (donor, z, scale) in enumerate(row):
    parent = next(name for name, head in SPINE if z >= head)
    if K['tied'] and K['tied'][1] <= z <= K['tied'][0]:
        parent = 'spine'
    t = thick[donor] * scale[0]
    nearest = min(picks, key=lambda q: abs(q - k))
    for side in ('left', 'right'):
        entry = dict(bone=NATIVE[side][picks.index(k)] if k in picks else next(extra), parent=parent, donor=donor, side=side,
                     z=round(z, 4), offset=round(inner(z) + t / 2, 4), lean=K['lean'], upright=round(upright(z), 3), scale=scale,
                     mirror=side == 'right', radius=[round(max(.04, .35 * t), 3), round(max(.06, .25 * base[donor] * scale[2]), 3)])
        if k not in picks:
            entry['template'] = NATIVE[side][picks.index(nearest)]
        layout.append(entry)
Path(sys.argv[2]).write_text(json.dumps(dict(midline=K['mid'], seatDepth=K['seatDepth'], plates=layout), indent=1) + '\n')
for p in layout[::2]:
    print(p['bone'], 'donor', p['donor'], 'z', p['z'], 'off', p['offset'], p['parent'], p.get('template', ''))
