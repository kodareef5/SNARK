"""Bind the reduced sculpt, welding chart twins for skinning only."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from rig import AT, TAIL, build


def ramp(a, b, v):
    w = np.clip((v-a)/(b-a), 0, 1)
    return w*w*(3-2*w)


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    weights = {name: np.zeros(len(points)) for name in AT}
    for chain, axis in [([f'neck_{i}' for i in range(1, 5)]+['head'], z), (TAIL, back)]:
        last = 'chest'
        for name in chain:
            center = abs(AT[name].y)
            half = .36 if name in TAIL else .238
            before = ramp(center-half, center+half, axis)
            weights[last] -= before
            weights[name] += before
            last = name
    weights['chest'] += 1
    gap = ramp(.432, .287, y+.06*(z-3.24))
    hinge = ramp(3.02, 3.46, z)
    weights['jaw'] = gap*hinge
    weights['head'] -= weights['jaw']
    rows = np.stack(list(weights.values()), axis=1)
    rows[rows < .003] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices]


def mound(body):
    import math
    import random
    from rig import B
    from mathutils import Vector
    rng = random.Random(101)
    points, faces, tex, bones = [], [], [], []

    def clod(at, size, sides, steps, name):
        ox, oy, oz = at
        width, height, depth = size
        phase = rng.uniform(0, 6)
        first = len(points)
        for k, (h, radius) in enumerate(steps):
            for j in range(sides):
                t = 2*math.pi*j/sides+phase
                r = radius * rng.uniform(.87, 1.09)
                x, z = r*math.cos(t), r*math.sin(t)
                points.append(B((ox+width*x, oy+height*(h+rng.uniform(-.11, .085)), oz+depth*z)))
                bones.append(name)
                tex.append((.43+(.12 if name == 'stones' else 0)+.025*x, .972+.021*z))
                if k:
                    p = first+k*sides
                    a, b = p+j, p+(j+1)%sides
                    faces.extend([(a-sides, b-sides, b), (a-sides, b, a)])
        top = len(points)-sides
        for j in range(1, sides-1):
            faces.extend([(top, top+j, top+j+1), (first, first+j+1, first+j)])

    clod((0, 0, 0), (.78, .282, .98), 21, [(-.4, 1.), (.22, .84), (.57, .59), (.93, .255)], 'earth')
    for j in range(12):
        a = (j+rng.uniform(-.22, .22))*math.tau/12
        r = rng.uniform(.38, .64)
        size = rng.uniform(.08, .166)
        clod((r*math.sin(a), .26*(1-r), 1.17*r*math.cos(a)), (size, size*.72, size*1.16),
             5, [(-1, .96), (.44, .78), (.83, .44)], 'stones')
    mesh = bpy.data.meshes.new('scree')
    mesh.from_pydata(points, [], [face[::-1] for face in faces])
    for face in mesh.polygons:
        face.use_smooth = True
    atlas = mesh.uv_layers.new()
    for i, loop in enumerate(mesh.loops):
        atlas.data[i].uv = tex[loop.vertex_index]
    mesh.materials.append(body.data.materials[0])
    soil = bpy.data.objects.new('scree', mesh)
    bpy.context.collection.objects.link(soil)
    for name in ['earth', 'stones']:
        soil.vertex_groups.new(name=name).add([i for i, n in enumerate(bones) if n == name], 1., 'REPLACE')
    bpy.ops.object.select_all(action='DESELECT')
    for o in (body, soil):
        o.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()


def make():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(Path(__file__).with_name('body.glb')), merge_vertices=False)
    imported = set(bpy.data.objects)-before
    body, = [o for o in imported if o.type == 'MESH']
    body.data.transform(body.matrix_world)
    body.parent = None
    body.matrix_world = Matrix.Identity(4)
    for other in imported-{body}:
        bpy.data.objects.remove(other, do_unlink=True)
    body.name = body.data.name = 'basilisk_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('basilisk') or bpy.data.materials.new('basilisk'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    mound(body)
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
