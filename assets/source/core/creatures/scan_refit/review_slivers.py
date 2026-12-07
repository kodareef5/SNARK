"""Bound the outward distance of long, thin triangles to the posed high mesh."""
import csv
import json
from pathlib import Path
import subprocess
import sys

import numpy as np


def check(high, low, names, out, visible=None):
    corners = low.points[low.tri]
    lengths = np.linalg.norm(corners - np.roll(corners, -1, axis=1), axis=2).max(1)
    double_area = np.linalg.norm(np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]), axis=1)
    altitude = double_area / np.maximum(lengths, 1e-9)
    subset = (lengths >= .05) & (lengths >= 10*altitude)
    np.savez(out / 'distance-input.npz', points=high.points, tri=high.tri,
             corners=corners[subset], face=np.flatnonzero(subset), source=low.ids[subset],
             kind=np.where(low.core[subset], 'liner', np.where(low.cap[subset], 'cap', 'skin')),
             bone=np.asarray(names)[low.bones[subset]],
             length=lengths[subset], altitude=altitude[subset])
    if visible:
        samples = dict(views=list(visible))
        for name, (face, point, pixel, outside) in visible.items():
            take = subset[face]
            for key, data in [('face', face), ('point', point), ('pixel', pixel), ('outline', outside)]:
                samples[name+'-'+key] = data[take]
        np.savez(out / 'visible-distances.npz', **samples)
    subprocess.run(['blender', '-b', '-t', '3', '--factory-startup', '--python-exit-code', '1',
                    '--python', __file__, '--', str(out), *(['--visible'] if visible else [])], check=True)


def surface_tree(points, tri):
    import bpy
    from mathutils.bvhtree import BVHTree

    mesh = bpy.data.meshes.new('Fitted scan')
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co', points.ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.update()
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    graph = bpy.context.evaluated_depsgraph_get()
    return BVHTree.FromObject(obj, graph)


def signed_distance(tree, point):
    from mathutils import Vector

    _, _, _, distance = tree.find_nearest(point)
    if distance < 1e-5:
        return 0.
    # Three skew ray parities avoid using the orientation of a single sheet at sharp rims.
    votes = 0
    for direction in ((.8163,.3041,.4912), (-.2193,.9042,.3661), (.3567,-.2059,.9117)):
        direction = Vector(direction).normalized()
        cursor = point
        crossings = 0
        while True:
            hit, _, _, _ = tree.ray_cast(cursor, direction)
            if hit is None:
                break
            cursor = hit + .00002*direction
            crossings += 1
        votes += crossings % 2
    return -distance if votes >= 2 else distance


def maximum(tree, face):
    from mathutils import Vector

    corners = [Vector(v) for v in face]
    best = max(signed_distance(tree, p) for p in corners)
    remaining = [corners]
    upper = best
    while remaining:
        a, b, c = remaining.pop()
        centre = (a+b+c)/3
        value = signed_distance(tree, centre)
        best = max(best, value)
        bound = value + max((p-centre).length for p in (a,b,c))
        # Signed distance is 1-Lipschitz. Keep subdividing until the threshold and millimetre bound agree.
        if (bound <= best + .001 and (bound <= .0100 or best > .0100)) or bound-value < .000001:
            upper = max(upper, bound)
            continue
        edges = ((a,b,c),(b,c,a),(c,a,b))
        start, end, third = max(edges, key=lambda row: (row[0]-row[1]).length_squared)
        middle = (start+end)/2
        remaining.extend(((start,middle,third), (middle,end,third)))
    return best, max(upper, best)


def measure(out, visible):
    with np.load(out / 'distance-input.npz') as d:
        tree = surface_tree(d['points'], d['tri'])
        corners, face, source, kind, bone, length, altitude = (d[k] for k in
              ('corners','face','source','kind','bone','length','altitude'))
    worst, bound, failed, unresolved = 0., 0., 0, 0
    path = out / 'slivers.csv'
    distances = np.zeros(len(face))
    with path.open('w') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(('packed_face','source_face','surface','bone','length_mm','altitude_mm','outside_mm','upper_mm'))
        for i, triangle in enumerate(corners):
            measured, upper = maximum(tree, triangle)
            distances[i] = measured
            worst, bound = max(measured, worst), max(upper, bound)
            failed += measured > .0100
            unresolved += measured <= .0100 < upper
            writer.writerow((face[i],source[i],kind[i],bone[i],
                             *(round(1000*v,3) for v in (length[i],altitude[i],measured,upper))))
            if i % 500 == 0:
                stream.flush()
    report = dict(tested=len(face), over10mm=failed, unresolved=unresolved, worstOutsideMM=round(1000*worst, 3),
                  upperMM=round(1000*bound, 3))
    (out / 'slivers.json').write_text(json.dumps(report, indent=2) + '\n')
    print(report, flush=True)
    if visible:
        from mathutils import Vector
        views = {}
        with np.load(out / 'visible-distances.npz') as data:
            for name in data['views']:
                indices = np.searchsorted(face, data[name+'-face'])
                exposed = distances[indices] > .010
                visible_faces = distances[np.unique(indices)]
                xyz = data[name+'-point'][exposed]
                measured = np.array([signed_distance(tree, Vector(point)) for point in xyz])
                far = measured > .010
                pixels = data[name+'-pixel'][exposed][far]
                np.save(out / (name+'-outside.npy'), pixels)
                views[str(name)] = dict(faces=len(visible_faces), facesOver10mm=int((visible_faces > .010).sum()),
                    maxFaceOutsideMM=round(1000*float(visible_faces.max(initial=0)), 3),
                    pixelsOver10mm=len(pixels), maxSampleOver10MM=round(1000*float(measured.max()), 3) if far.any() else None,
                    outsideHighOutlinePixels=int(data[name+'-outline'][exposed][far].sum()))
        (out / 'visible-slivers.json').write_text(json.dumps(views, indent=2) + '\n')


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:]
    measure(Path(args[0]), '--visible' in args)
