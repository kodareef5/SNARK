"""Write layout.json: two near-upright staggered rows with a gap for the seat.

layout.py SURFACE_JSON LAYOUT_JSON [knobs.json], where SURFACE_JSON is build_plates.py's surface.json.
"""
import json
import sys
from pathlib import Path

old = json.loads(Path(sys.argv[1]).read_text())['sources']
knobs = json.loads(Path(sys.argv[3]).read_text()) if len(sys.argv) > 3 else {}
K = dict(mid=0.0497, seatDepth=0.035, seatFront=1.25, seatBack=0.25, frontGap=0.09, backGap=0.10, lean=6, side0=0.025, neckSide=0.008, frontUpright=0.5, backUpright=0.2,
         frontScale={'0': [1.4, 1.6, 1.3], '1': [1.1, 1.25, 1.05], '2': [1.0, 1.1, 1.0], '3': [1.0, 1.05, 1.0]},
         backScale={'4': [0.9, 1.0, 0.80], '5': [0.9, 1.0, 0.78], '6': [0.9, 1.0, 0.80], '7': [1.0, 1.0, 0.95],
                    '8': [1.0, 1.0, 1.0], '9': [1.0, 1.2, 1.0], '10': [1.1, 1.3, 1.0]},
         front=[3, 2, 1, 0], frontTrail=[3, 2, 1], back=[4, 5, 6, 7, 8, 9, 10], frontLead='left', backLead='left')
K.update(knobs)
base = {s['id']: s['baseLengthM'] for s in old}
thick = {s['id']: s['thicknessM'] for s in old}


def row(donors, scales, start, direction, gap):
    """Centres along one row from the seat edge outwards, each base clear of the next by the gap."""
    out, edge = [], start
    for d in donors:
        length = base[d] * scales[str(d)][2]
        centre = edge + direction * length / 2
        out.append((d, centre, scales[str(d)]))
        edge = centre + direction * (length / 2 + gap)
    return out


def segment(donors, trail, scales, start, direction, lead, gap):
    a = row(donors, scales, start, direction, gap)
    # The trailing row starts half the first spacing further from the seat.
    first = base[donors[0]] * scales[str(donors[0])][2]
    b = row(trail, scales, start + direction * (first / 2 + gap / 2), direction, gap)
    other = 'right' if lead == 'left' else 'left'
    return [(lead, *p) for p in a] + [(other, *p) for p in b]


plates = segment(K['front'], K['frontTrail'], K['frontScale'], K['seatFront'], 1, K['frontLead'], K['frontGap'])
plates += segment(K['back'], K['back'], K['backScale'], K['seatBack'], -1, K['backLead'], K['backGap'])
plates.sort(key=lambda p: -p[2])

# Standing heads of the spine: a plate rides the bone whose segment holds its base.
SPINE = [('neck_3', 2.55), ('neck_2', 2.19), ('neck_1', 1.77), ('chest', .94), ('spine', .15), ('pelvis', -.95),
         ('tail_1', -1.61), ('tail_2', -2.21), ('tail_3', -2.82), ('tail_4', -3.44), ('tail_5', -4.04), ('tail_6', -9)]
NATIVE = {'left': ['plate_00', 'plate_03', 'plate_05', 'plate_07', 'plate_09', 'plate_11', 'plate_13', 'plate_15'],
          'right': ['plate_01', 'plate_02', 'plate_04', 'plate_06', 'plate_08', 'plate_10', 'plate_12', 'plate_14']}
names, extra = {}, iter(f'plate_{i}' for i in range(16, 40))
for side in ('left', 'right'):
    mine = [k for k, p in enumerate(plates) if p[0] == side]
    n = len(mine)
    picks = sorted({round(i * (n - 1) / 7) for i in range(8)})
    assert len(picks) == 8, picks
    for j, k in enumerate(mine):
        if j in picks:
            names[k] = NATIVE[side][picks.index(j)]
    for j, k in enumerate(mine):
        if k not in names:
            nearest = min(picks, key=lambda q: abs(q - j))
            names[k] = next(extra)
            names[(k, 'template')] = NATIVE[side][picks.index(nearest)]

layout = []
for k, (side, donor, z, scale) in enumerate(plates):
    parent = next(name for name, head in SPINE if z >= head)
    t = thick[donor] * scale[0]
    front = z > K['seatFront'] - .01
    entry = dict(bone=names[k], parent=parent, donor=donor, side=side, z=round(z, 4),
                 offset=round(t / 2 + (K['neckSide'] if front else K['side0']), 4), lean=K['lean'],
                 upright=K['frontUpright'] if front else K['backUpright'], scale=scale, mirror=side == 'right',
                 radius=[round(max(.04, .35 * t), 3), round(max(.06, .25 * base[donor] * scale[2]), 3)])
    if (k, 'template') in names:
        entry['template'] = names[(k, 'template')]
    layout.append(entry)
Path(sys.argv[2]).write_text(json.dumps(dict(midline=K['mid'], seatDepth=K['seatDepth'], plates=layout), indent=1) + '\n')
for p in layout:
    print(p['bone'], p['side'][0], 'donor', p['donor'], 'z', p['z'], 'off', p['offset'], p['parent'], p.get('template', ''))
