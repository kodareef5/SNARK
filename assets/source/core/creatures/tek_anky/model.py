"""Bind the reduced sculpt, welding chart twins for skinning only."""
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix
import numpy as np

from rig import AT, PAWS, build


def ramp(a, b, v):
    w = np.clip((v-a)/(b-a), 0, 1)
    return w*w*(3-2*w)


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    weights = {name: np.zeros(len(points)) for name in AT}
    trunk = ramp(-1.95, -.95, z)
    neck = ramp(1.59, 2.22, z)
    head = ramp(2.38, 3.04, z)
    jaw = ramp(3.09, 3.43, z)*ramp(1.98, 1.865, y+.22*(z-3.47))
    tail = ramp(2.36, 2.90, back)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    weights['neck'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    for i in range(2, 7):
        edge = AT[f'tail_{i}'].y
        w = ramp(edge-.264, edge+.264, back)
        weights[f'tail_{i-1}'] = tail*(1-w)
        tail *= w
    weights['tail_6'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        lateral = x if paw.endswith('_l') else -x
        foot = ramp(.47, .21, y)
        bend = ramp(1.16, .67, y)
        axle = 1.57 if fore else -1.58
        exposed = ramp(1.04, .72, y)*ramp(.81, .65, abs(z-axle))
        shoulder = ramp(.55, .95, lateral)*ramp(1.82, 1.46, y)*ramp(.75, .50, abs(z-axle))
        share = np.maximum(exposed, shoulder)*ramp(.21, .38, lateral)
        for row in weights.values():
            row *= 1-share
        weights[paw] = share*foot
        weights[paw.replace('paw', 'lower')] = share*(bend-foot)
        weights[paw.replace('paw', 'upper')] = share*(1-bend)
    # Smooth across the armpit along the surface, keeping flat soles rigid.
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .51*ramp(.26, .54, y)*ramp(3.38, 3.08, z)
    rows = np.stack(list(weights.values()), axis=1)
    for _ in range(4):
        mean = np.zeros_like(rows)
        np.add.at(mean, src, rows[dst])
        rows += mix[:, None]*(mean/degree[:, None]-rows)
    # Lock each tube to its recoil slide and keep the cockpit casting rigid.
    cockpit = (abs(x) < .76) & (y > 2.16) & (abs(z) < 1.14)
    rows[cockpit] = 0
    rows[cockpit, list(AT).index('chest')] = 1
    for side, sign in [('l', 1), ('r', -1)]:
        tube = (abs(x-sign*1.105)<.22) & (abs(y-2.446)<.20) & (z>1.78)
        rows[tube] = 0
        rows[tube, list(AT).index('gun_'+side)] = 1
    rows[np.arange(len(points))[:, None], np.argsort(-rows, axis=1)[:, 4:]] = 0
    rows[rows < .012] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices]


def twin(mesh):
    # Mirror the sculpt's single barrel onto the other shoulder, sharing the original bake.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    barrel = [f for f in bm.faces if all(v.co.y < -1.53 and abs(v.co.x-1.105)<.238 and
                                         abs(v.co.z-2.446)<.218 for v in f.verts)]
    faces = [f for f in bmesh.ops.duplicate(bm, geom=barrel)['geom'] if isinstance(f, bmesh.types.BMFace)]
    vertices = {v for f in faces for v in f.verts}
    for v in vertices:
        v.co.x *= -1
    bmesh.ops.reverse_faces(bm, faces=faces)
    bmesh.ops.remove_doubles(bm, verts=list(vertices), dist=.0001)
    rim = [e for f in faces if f.is_valid for e in f.edges if e.is_boundary]
    if any(v.co.y < -2.3 for e in rim for v in e.verts):
        raise ValueError('Open edge on the recoil slide')
    points = {v for e in rim for v in e.verts}
    for f in faces:
        if f.is_valid and all(v in points for v in f.verts):
            bm.faces.remove(f)
    rim = [e for f in faces if f.is_valid for e in f.edges if e.is_boundary]
    for e in rim:
        for v in e.verts:
            v.co.y = -1.671
    cap = bmesh.ops.holes_fill(bm, edges=rim, sides=0)['faces']
    layer = bm.loops.layers.uv.active
    for f in cap:
        for loop in f.loops:
            x, _, z = loop.vert.co
            loop[layer].uv = (.98 + .05*(x+1.105), .02 + .05*(z-2.446))
    bmesh.ops.triangulate(bm, faces=cap)
    bm.to_mesh(mesh)
    bm.free()


def cabin(mesh):
    for loop in mesh.uv_layers.active.data:
        loop.uv.y = .0625+.9375*loop.uv.y
    for v in mesh.vertices:
        x, z, y = abs(v.co.x), -v.co.y, v.co.z
        if y > 2.18 and x < .5 and -.2 < z < .74:
            space = ramp(.48,.332,x)*ramp(.087,.24,z)*ramp(.73,.62,z)
            v.co.z -= max(0, y-2.286)*space
    mesh.update()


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
    body.name = body.data.name = 'tek_anky_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('carapace') or bpy.data.materials.new('carapace'))
    twin(body.data)
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    cabin(body.data)
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
