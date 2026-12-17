"""Reduce the four painted levels and draw the last two in sampled flat colours."""

import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image

from stalk_levels import stalk_levels
from mesh_io import HERE, OUT, surface_attributes, write_mesh


def palette(folder):
    base = Image.open(folder / 'anglerfish_base.png').convert('RGB').resize((1024, 1024), Image.Resampling.BOX)
    regions = np.array(Image.open(folder / 'anglerfish_mask.png').convert('RGB').resize(base.size, Image.Resampling.NEAREST))
    colour = np.asarray(base)
    red, green, blue = colour.astype(float).transpose(2, 0, 1)
    labels = np.zeros(base.size, dtype='u1')
    for i, rgb in enumerate([(255,0,0), (0,255,0), (0,0,255), (0,255,255), (255,0,255)], 1):
        labels[(regions == rgb).all(2)] = i
    clean = labels == 0
    labels[clean & (red > green*1.20) & (red > 56)] = 6
    labels[clean & (red > 128) & (green > 80) & (blue > 75)] = 7
    labels[clean & (red > 110) & (green > blue*1.8)] = 8
    labels[(labels == 1) & (green > 90)] = 9
    labels[(labels == 2) & (blue > 105)] = 10
    labels[(labels == 3) & (green > 98)] = 11
    colors = np.array([np.median(colour[labels == i], axis=0) if np.any(labels == i) else [24,40,52]
                       for i in range(12)]) / 255
    labels.tofile(OUT / 'flat-palette-index.bin')
    return np.where(colors <= .04045, colors / 12.92, ((colors+.055)/1.055)**2.4)


def root_weights(geo, atlas, tri):
    longitudinal = np.ones(len(geo['positions']))
    for ids, uv, chart in zip(geo['faces'], geo['uv'], geo['charts']):
        if chart.endswith(('_front', '_back')) or chart == 'stalk':
            for i, v in zip(ids[ids >= 0], uv[:, 1]):
                longitudinal[i] = min(longitudinal[i], v)
        elif chart == 'stalk_root':
            longitudinal[ids[ids >= 0]] = 0
    weight = np.empty(tri.max()+1)
    weight[tri] = np.clip(1-longitudinal[atlas['tri']]*4, 0, 1)
    return weight


def seat_roots(attrs, tri, root):
    p = attrs['POSITION']
    appendage = sum(a for k, a in attrs.items() if k.startswith('_HINT_') and k != '_HINT_JAW_HINT') > 0
    torso = p[tri[~appendage[tri].any(1)]]
    for name, axis, outward in [('STALK', 1, 1), ('DORSAL', 1, 1), ('ANAL', 1, -1),
                                ('PECTORAL_L', 0, 1), ('PECTORAL_R', 0, -1)]:
        axes = [k for k in range(3) if k != axis]
        ab = torso[:, 1][:, axes] - torso[:, 0][:, axes]
        ac = torso[:, 2][:, axes] - torso[:, 0][:, axes]
        det = ab[:, 0]*ac[:, 1] - ab[:, 1]*ac[:, 0]
        inv = np.divide(1, det, out=np.zeros_like(det), where=abs(det)>1e-10)
        for i in np.flatnonzero((attrs['_HINT_'+name] > 0) & (root > 0)):
            delta = p[i, axes] - torso[:, 0][:, axes]
            u = (delta[:, 0]*ac[:, 1]-delta[:, 1]*ac[:, 0])*inv
            v = (ab[:, 0]*delta[:, 1]-ab[:, 1]*delta[:, 0])*inv
            inside = (inv != 0) & (u >= -.002) & (v >= -.002) & (u+v <= 1.002)
            if np.any(inside):
                hit = torso[:, 0, axis]*(1-u-v) + torso[:, 1, axis]*u + torso[:, 2, axis]*v
                inset = .035 if name == 'STALK' else .014
                distance = max(0, p[i, axis]*outward-(hit[inside]*outward).max()+inset)
                p[i, axis] -= outward*distance*root[i]


def main(folder):
    atlas = np.load(OUT / 'atlas.npz')
    attrs, tri = surface_attributes(atlas)
    xyz, normal = attrs['POSITION'], attrs['NORMAL']
    part = np.zeros(len(xyz), 'u1')
    part[attrs['_HINT_STALK'] > 0] = 1
    part[attrs['_HINT_LURE'] > 0] = 2
    for name in ('pectoral_l', 'pectoral_r', 'pelvic_l', 'pelvic_r', 'dorsal', 'anal', 'caudal'):
        part[attrs['_HINT_'+name.upper()] > 0] = 3
    for name in ('eye_l', 'eye_r', 'fangs_upper', 'fangs_lower'):
        part[attrs['_HINT_'+name.upper()] > 0] = 4
    ink = palette(folder)
    geo = np.load(OUT / 'geometry.npz')
    root = root_weights(geo, atlas, tri)
    stalk = stalk_levels(geo, np.load(OUT / 'corners.npz'), tri)
    keep = part[tri[:, 0]] != 1
    budgets = np.array([3500, 1400, 500, 160, 60]) - [len(t) for t in stalk]
    data = dict(pos=xyz, tri=tri[keep], uv=attrs['TEXCOORD_0'], normal=normal, tangent=attrs['TANGENT'],
                part=part, zones=part[tri[keep, 0]], budgets=budgets)
    (OUT/'reducer-input.json').write_text(json.dumps({k:v.ravel().tolist() for k,v in data.items()}, separators=(',', ':')))
    subprocess.run(['bun', HERE / 'reduce.ts', OUT], check=True)
    counts = [dict(triangles=len(tri), vertices=len(xyz))]
    for level, item in enumerate(json.loads((OUT / 'reduced.json').read_text()), 1):
        select = np.array(item['first'])
        indices = np.array(item['tri']).reshape(-1, 3)
        both = np.concatenate([select[indices], stalk[level-1]])
        verts, indices = np.unique(both, return_inverse=True)
        indices = indices.reshape(-1, 3)
        use = {k:v[verts] for k, v in attrs.items()}
        if level >= 4:
            colors = np.r_[item['ink'], np.full(len(stalk[level-1]), 1)]
            original = both.ravel()
            unique, indices = np.unique(np.c_[original, np.repeat(colors, 3)], axis=0, return_inverse=True)
            indices = indices.reshape(-1, 3)
            use = {k:v[unique[:, 0]] for k,v in attrs.items() if k not in ('TEXCOORD_0', 'TANGENT')}
            use['COLOR_0'] = ink[unique[:, 1]]
            seat_roots(use, indices, root[unique[:, 0]])
        write_mesh(HERE / f'body_LOD{level}.glb', use, indices)
        counts.append(dict(triangles=len(indices), vertices=len(use['POSITION'])))
    (OUT / 'level-stats.json').write_text(json.dumps(counts, indent=2)+'\n')
    print(counts)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--textures', type=Path, default=HERE / 'tex')
    main(parser.parse_args().textures)
