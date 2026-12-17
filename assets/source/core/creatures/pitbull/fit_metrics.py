"""Measure the fittings against the welded coat after mesh relaxation."""

import json
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def summary(values):
    return {key: round(float(value), 3) for key, value in
            zip(('min', 'median', 'max'), np.percentile(values, [0, 50, 100]))}


def sample_face(p, n, skin):
    weights = np.array([(n-i-j, i, j) for i in range(n+1) for j in range(n+1-i)]) / n
    values = []
    for xyz in weights @ p:
        pt = Vector(xyz)
        loc, axis, _, gap = skin.find_nearest(pt)
        values.append(np.copysign(gap * 1000, (pt - loc).dot(axis)))
    return values


def measure(body):
    mesh = body.data
    mesh.calc_loop_triangles()
    pos = np.array([v.co[:] for v in mesh.vertices])
    tri = np.array([t.vertices[:] for t in mesh.loop_triangles])
    role = np.array([mesh.materials[t.material_index].name for t in mesh.loop_triangles])
    skin = BVHTree.FromPolygons(pos, tri[role == 'coat'], all_triangles=True)
    collar_ids = {v.index for v in mesh.vertices if any(
        g.group == body.vertex_groups['collar'].index for g in v.groups)}

    # Only the girth among the three pack trims wraps under the ribs.
    trims = tri[role == 'pack_trim']
    girth = set(trims[pos[trims, 2].min(axis=1) < .32].ravel())
    while True:
        connected = np.isin(trims, list(girth)).any(axis=1)
        gathered = set(trims[connected].ravel())
        if gathered == girth:
            break
        girth = gathered

    pieces = {'collar': tri[role == 'collar'], 'girth': trims[connected],
              'ring': tri[(role == 'ring') & np.isin(tri[:, 0], list(collar_ids))]}
    result = {}
    for name, faces in pieces.items():
        gaps = {'inner': [], 'outer': [], 'edge': []}
        bound_low, bound_high = np.inf, -np.inf
        coarse_count, fine_count = 0, 0
        for p in pos[faces]:
            normal = np.cross(p[1] - p[0], p[2] - p[0])
            normal /= np.linalg.norm(normal)
            _, near_normal, _, _ = skin.find_nearest(Vector(p.mean(axis=0)))
            dot = normal @ near_normal
            side = 'inner' if dot < -.57 else 'outer' if dot > .57 else 'edge'
            longest = np.linalg.norm(p - np.roll(p, 1, axis=0), axis=1).max()
            n = max(1, int(np.ceil(longest / .00055)))
            values = sample_face(p, n, skin)
            gaps[side].extend(values)
            coarse_count += len(values)
            # Every point is within two thirds of a cell edge of a sample.
            reach = 1000 * (2/3) * longest / n
            lower, upper = min(values) - reach, max(values) + reach
            if (name == 'collar' and upper > 4.92) or lower < (1.02 if name == 'girth' else .10):
                n = max(n, int(np.ceil(longest / .00008)))
                fine = sample_face(p, n, skin)
                # Retain the uniform grid for the median and refine only the extrema.
                gaps[side].extend([min(fine), max(fine)])
                fine_count += len(fine)
                reach = 1000 * (2/3) * longest / n
                lower, upper = min(fine) - reach, max(fine) + reach
            bound_low = min(bound_low, lower)
            bound_high = max(bound_high, upper)
        points = pos[np.unique(faces)]
        all_gaps = np.concatenate([values for values in gaps.values() if values])
        result[name] = {'triangles': len(faces), 'all_mm': summary(all_gaps),
                        'sample_count': coarse_count + fine_count, 'refinement_samples': fine_count, 'z_mm': summary(points[:, 2] * 1000),
                        'extreme_z_points_mm': np.round(1000 * points[[points[:,2].argmin(), points[:,2].argmax()]], 2).tolist(),
                        'bounds_mm': [float(np.floor(1000*bound_low)/1000), float(np.ceil(1000*bound_high)/1000)]}
        result[name].update({key + '_mm': summary(values) for key, values in gaps.items() if values})
    ring_tree = BVHTree.FromPolygons(pos, pieces['ring'], all_triangles=True)
    collar_tree = BVHTree.FromPolygons(pos, pieces['collar'], all_triangles=True)
    result['ring']['crosses_front_hem'] = bool(ring_tree.overlap(collar_tree))
    return result


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[5] / 'var/pitbull'
    filename = root / 'fit-metrics.json'
    data = json.loads(filename.read_text()) if filename.exists() else {}
    label = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'after'
    data[label] = measure(bpy.data.objects['body'])
    data['method'] = ('Signed nearest distance to welded coat triangles. Every fitting triangle '
                      'has a barycentric sample grid with edges at most 0.55 mm. Final extrema near a fit limit use 0.08 mm. Inner and outer '
                      'faces have normal alignment above 0.57 in magnitude.')
    filename.write_text(json.dumps(data, indent=2) + '\n')
    print(json.dumps(data[label], indent=2))
