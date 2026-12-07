"""Collapse the corrected shell in Blender before fitting cast joints and chart boundaries."""
from pathlib import Path
import sys

import bpy
import numpy as np


def decimate(points, faces, count):
    rounded = np.rint(points*1.e6).astype('i4')
    _, keep, weld = np.unique(rounded, axis=0, return_index=True, return_inverse=True)
    mesh = bpy.data.meshes.new('corrected')
    mesh.from_pydata(points[keep].tolist(), [], weld[faces].tolist())
    mesh.update()
    obj = bpy.data.objects.new('corrected', mesh)
    bpy.context.collection.objects.link(obj)
    modifier = obj.modifiers.new('Reduce', 'DECIMATE')
    modifier.ratio = min(1., count / len(faces))
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    reduced = evaluated.to_mesh()
    p = np.empty(len(reduced.vertices)*3, 'f4')
    reduced.vertices.foreach_get('co', p)
    f = np.empty(len(reduced.loops), 'i4')
    reduced.loops.foreach_get('vertex_index', f)
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return p.reshape(-1, 3), f.reshape(-1, 3)


def main(source, output):
    import json
    plan = json.loads(Path(__file__).with_name('plates.json').read_text())['plates']
    raw = np.load(source)
    points, faces, labels = raw['points'], raw['tri'], raw['face_plate']
    source = raw['face_source']
    parts = {}
    for i, recipe in enumerate(plan):
        key = str(recipe['source'])
        if key+'p' in parts:
            continue
        f = faces[(labels == i) & (source >= 0)]
        used, local = np.unique(f, return_inverse=True)
        p = points[used]
        count = round(54 + 410*np.ptp(p, axis=0).max())
        parts[key+'p'], parts[key+'f'] = decimate(p, local.reshape(-1, 3), count)
        print(key, len(parts[key+'f']), flush=True)
    np.savez(output, **parts)


if __name__ == '__main__':
    main(*sys.argv[-2:])
