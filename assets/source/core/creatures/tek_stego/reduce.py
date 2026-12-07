"""Reduce the corrected standing surface and register shared body and plate charts."""
import argparse
import json
import sys
import subprocess
from pathlib import Path

import numpy as np
import xatlas
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
sys.path.insert(0, str(HERE))
from low import adjacency, close_pinholes, compact, half_surface, mirror_surface, simplify, triangles, unit, vertex_normals, weld
from reduce_surface import Survey, merge_short_edges, outside, refine_edges, refine_interiors
from surface_charts import charts
from contours import recover
from low_plates import plate_template
from review_surface import camera
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh
from low_atlas import snap


def reduced(points, faces, target):
    p, f = weld(points, faces)
    p, f = simplify(p, f, target)
    _, inverse, count = np.unique(np.sort(f, axis=1), axis=0, return_inverse=True, return_counts=True)
    return compact(p, f[count[inverse] == 1])


def surface(p, f, survey, closed=True):
    p = p.astype('f4')
    p, f = merge_short_edges(p, f)
    source, bary = survey.coordinates(p, vertex_normals(p, f))
    contact = np.einsum('nij,ni->nj', survey.xyz[source], bary)
    over = np.linalg.norm(contact - p, axis=1) > .003
    ids = np.flatnonzero(over)
    restore = ids[outside(survey, p[ids])]
    p[restore] = contact[restore]
    p, f = refine_edges(survey, p, f)
    p, f = refine_interiors(survey, p, f)
    p, f = merge_short_edges(p, f, minimum=.0007)
    f = f[(f != np.roll(f, 1, axis=1)).all(axis=1)]
    if not closed:
        return compact(p, f)
    used, f = close_pinholes(p, f)
    return p[used], f


def body_charts(p, f, mid):
    seed, tri = half_surface(p - mid, f, 6000)
    tri = tri[(tri != np.roll(tri, 1, axis=1)).all(axis=1)]
    seed, tri = compact(seed, tri)
    half_uv = unwrap(seed, tri)
    guide, tri = mirror_surface(seed, tri, p - mid, vertex_normals(p, f), cKDTree(p - mid))
    guide_uv = np.concatenate([half_uv, half_uv[:, ::-1]])
    registered = dict(exterior_count=len(tri), points=guide + mid, tri=tri, uv=guide_uv)
    return charts(p, f, p, registered, dict(forward=np.inf, above=np.inf))


def unwrap(points, faces):
    _, tri, uv = xatlas.parametrize(points.astype('f4'), faces.astype('u4'))
    return uv[tri]


def packed_uv(faces, uv):
    grid = np.rint(uv.astype('f8')*65535).astype('i8')
    def det(c):
        ab, ac = c[:,1]-c[:,0], c[:,2]-c[:,0]
        return ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0]
    if not np.isfinite(uv).all():
        raise ValueError('Non-finite atlas chart')
    sign = np.sign(det(uv))
    sign[sign == 0] = 1
    for i in np.flatnonzero(det(grid)*sign <= 0):
        face = grid[i].copy()
        for radius in (1,2,4):
            trials = []
            for corner in range(3):
                for axis in (0,1):
                    for direction in (1,-1):
                        test = face.copy()
                        test[corner,axis] += direction*radius
                        trials.append(test)
            area = det(np.array(trials))*sign[i]
            if area.max() > 0:
                grid[i] = trials[area.argmax()]
                break
        else:
            grid[i] = face[0]+np.array([[0,0],[1,0],[0,int(sign[i])]])
    # Quantized mirror borders may coincide at a point, but each winding needs its own tangent.
    seen = {(v,*xy) for f,g in zip(faces[sign>0],grid[sign>0]) for v,xy in zip(f,g)}
    for i in np.flatnonzero(sign<0):
        if any((v,*xy) in seen for v,xy in zip(faces[i],grid[i])):
            grid[i,:,0] += 1
    return np.clip(grid,0,65535).astype('f4')/65535


def gather(scan, output):
    plan = json.loads((HERE / 'plates.json').read_text())
    high = np.load(scan)
    p, f, labels = high['points'], high['tri'], high['face_plate']
    body_faces = f[labels == -1]
    reduced_path = output.with_name('plate-seeds.npz')
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                    '--python', str(HERE / 'decimate.py'), '--', str(scan), str(reduced_path)], check=True)
    castings = np.load(reduced_path)
    body = Survey(p, body_faces)
    print('Reducing scan body', flush=True)
    bp, bf = surface(*reduced(p, body_faces, 12600), body)
    review = json.loads((HERE / 'review.json').read_text())
    shots = [s for s in review['shots'] if s['name'] in review['auditViews']]
    scene = EmbreeScene()
    geometry = TriangleMesh(scene, p, f)
    silhouettes = []
    for shot in shots:
        eye, rays, _ = camera(shot, .56, 880, 580)
        silhouettes.append(scene.run(np.tile(eye, (len(rays),1)), rays, output=1))
    bp, bf = recover(bp, bf, body, shots, 95, silhouettes)
    bp, bf = surface(bp, bf, body)
    # A collapsed detail tip still needs distinct positions on the pack's coordinate grid.
    graph = adjacency(len(bp), bf)
    for _ in range(6):
        bad = np.unique(bf[np.linalg.norm(triangles(bp,bf),axis=1) < 2.e-7])
        if not len(bad):
            break
        inward = graph[bad] @ bp / graph[bad].sum(axis=1).A1[:,None] - bp[bad]
        bp[bad] += unit(inward)*.0008
    landmarks = json.loads((HERE / 'landmarks.json').read_text())
    for tip in landmarks['spikeTips'].values():
        bp[np.linalg.norm(bp-tip,axis=1).argmin()] = tip
    print('Registering body charts', len(bf), flush=True)
    mid = np.array([-plan['rawSymmetryZ'] * plan['metresPerUnit'], 0, 0])
    body_uv, flank = body_charts(bp, bf, mid)
    body_uv = packed_uv(bf, body_uv.astype('f8') * [1., .75])
    parts = [(bp, bf, body_uv, flank, -1, np.zeros(len(bf), bool))]
    donors = {}
    for index, row in enumerate(plan['plates']):
        faces = f[labels == index].copy()
        start = faces.min()
        high_points = p[start:faces.max()+1]
        faces -= start
        donor = row['source']
        if donor not in donors:
            kind = high['face_source'][labels == index]
            survey = Survey(high_points, faces)
            skin = Survey(high_points, faces[kind >= 0])
            pp, pf = surface(castings[str(donor)+'p'], castings[str(donor)+'f'], survey, closed=False)
            pp, pf = recover(pp, pf, skin, shots, 3, silhouettes)
            pp, pf = surface(pp, pf, survey, closed=False)
            # The surveyed outer cut remains open until its true pad has been seated.
            pf, corners, bary, pad, is_pad = plate_template(pp, pf, high_points, faces, kind, skin)
            pp = np.einsum('nij,ni->nj', high_points[corners], bary)
            puv = unwrap(pp, pf)
            donors[donor] = (pf, puv, corners, bary, pad, is_pad, row['mirror'])
        pf, puv, vertices, bary, pad, is_pad, mirror = donors[donor]
        pp = np.einsum('nij,ni->nj', high_points[vertices], bary)
        offsets = json.loads((HERE / 'pad-offsets.json').read_text())
        pp[pad] += offsets[row['bone']]
        if mirror != row['mirror']:
            pf, puv = pf[:, ::-1], puv[:, ::-1]
        parts.append((pp, pf, puv, np.zeros(len(pf), 'u1'), index, is_pad))
        print('Plate', index, len(pf), flush=True)

    # Donors occupy one strip. Each copy uses exactly the same chart and guard texels.
    from rectpack import newPacker
    areas = {}
    for pp, pf, _, _, i, _ in parts[1:]:
        donor = plan['plates'][i]['source']
        areas[donor] = max(areas.get(donor, 0), np.linalg.norm(triangles(pp, pf), axis=1).sum()/2)
    lo, hi = 1., 2048.
    for _ in range(16):
        density = (lo + hi) / 2
        pack = newPacker(rotation=False)
        pack.add_bin(2048, 512)
        for key, area in areas.items():
            side = round(np.sqrt(area)*density)+8
            pack.add_rect(side, side, rid=key)
        pack.pack()
        if len(pack.rect_list()) == len(areas):
            lo, boxes = density, pack.rect_list()
        else:
            hi = density
    placement = {key: (x, y, w) for _, x, y, w, _, key in boxes}
    points, faces, uv, sides, plate, source = [], [], [], [], [], []
    offset = 0
    for pp, pf, coords, flank, i, _ in parts:
        if i >= 0:
            donor = plan['plates'][i]['source']
            x, y, w = placement[donor]
            coords = (coords*(w-8) + [x+4, 1536+y+4])/2048
            ids = np.flatnonzero(labels == i)
            survey = Survey(p, f[ids])
        else:
            survey, ids = body, np.flatnonzero(labels == -1)
        source.append(ids[survey.coordinates(pp[pf].mean(1), unit(triangles(pp, pf)))[0]])
        points.append(pp)
        faces.append(pf + offset)
        uv.append(coords)
        sides.append(flank)
        plate.append(np.full(len(pf), i, 'i2'))
        offset += len(pp)
    p, f = np.vstack(points).astype('f4'), np.vstack(faces).astype('i4')
    normals = vertex_normals(p, f).astype('f4')
    np.savez_compressed(output, points=p, tri=f, normals=normals, uv=np.vstack(uv).astype('f4'),
                        flank=np.concatenate(sides), face_pad=np.concatenate([part[5] for part in parts]), face_plate=np.concatenate(plate), face_source=np.concatenate(source))
    print('Exterior triangles', len(f), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scan', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    gather(args.scan, args.output)
