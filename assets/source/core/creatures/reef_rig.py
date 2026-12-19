"""Skin the two swimmers and export their 30 Hz strokes."""
from math import radians
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector
import numpy as np


def blender(point):
    x, y, z = point
    return Vector((x, -z, y))


def ramp(lo, hi, value):
    t = np.clip((value-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def pulse(t, a, b, c):
    return ramp(a, b, t)*ramp(c, b, t)


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


def skin(mesh, bones, weights):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    maps = weights(points[:, (0, 2, 1)]*[1, 1, -1])
    rows = np.stack([maps[name] for name in bones], axis=1)
    # Smooth across the web at a fin root without reaching the next fin.
    a, b = indices.ravel()[np.array([e.vertices[:] for e in mesh.edges])].T
    ends = np.concatenate([a, b])
    count = np.bincount(ends)[:, None]
    for _ in range(2):
        other = np.zeros_like(rows)
        np.add.at(other, ends, rows[np.concatenate([b, a])])
        rows = .67*rows+.33*other/count
    rows[rows < .004] = 0
    rows[np.arange(len(rows))[:, None], rows.argsort()[:, :-4]] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices.ravel()]


def make(script, bones, weights, levels=()):
    path = Path(script).parent
    name = path.name
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path/'body.glb'), merge_vertices=False)
    imported = set(bpy.data.objects)-before
    body, = [o for o in imported if o.type == 'MESH']
    body.data.transform(body.matrix_world)
    body.parent = None
    body.matrix_world = Matrix.Identity(4)
    for other in imported-{body}:
        bpy.data.objects.remove(other, do_unlink=True)
    body.name = body.data.name = name+'_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
    data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for key, (parent, at) in bones.items():
        bone = data.edit_bones.new(key)
        bone.head = blender(at)
        bone.tail = bone.head+Vector((0, .04, 0))
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for level, target in enumerate(levels, 1):
        import bmesh
        low = body.copy()
        low.data = body.data.copy()
        low.name = low.data.name = f'{name}_body_LOD{level}'
        bpy.context.collection.objects.link(low)
        bpy.context.view_layer.objects.active = low
        bm = bmesh.new()
        bm.from_mesh(low.data)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000001)
        bm.to_mesh(low.data)
        bm.free()
        modifier = low.modifiers.new('reduce', 'DECIMATE')
        modifier.ratio = target/len(low.data.polygons)
        modifier.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        bind(low, arm, bones, weights)
    bind(body, arm, bones, weights)


def bind(body, arm, bones, weights):
    groups = [body.vertex_groups.new(name=key) for key in bones]
    for i, row in enumerate(skin(body.data, bones, weights)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


def animate(script, loops, once, pose):
    arm = bpy.data.objects[Path(script).parent.name]
    arm.animation_data_create()
    for name, frames in {**loops, **once}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in loops
        for frame in range(frames+int(loop)):
            t = (frame % frames)/(frames if loop else frames-1)
            rotations, shifts = pose(name, t)
            for key, q in rotations.items():
                bone = arm.pose.bones[key]
                bone.rotation_quaternion = q
                bone.keyframe_insert('rotation_quaternion', frame=frame)
                if key in shifts:
                    bone.location = blender(shifts[key])
                    bone.keyframe_insert('location', frame=frame)
        arm.animation_data.action = None
    bpy.context.scene.frame_set(0)
