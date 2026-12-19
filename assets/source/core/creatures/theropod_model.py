"""Bind the welded sculpt, leaving UV and normal seams on the exported mesh."""
import bpy
import numpy as np
from mathutils import Matrix, Vector

from rig import AT, PARENT, SPECIES, HERE
from frame import ramp


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    allo = SPECIES == 'allosaur'
    bary = SPECIES == 'baryonyx'
    carno = SPECIES == 'carno'
    light = SPECIES == 'deinonychus'
    scale = .42 if light else .89 if carno else 1
    weights = {name: np.zeros(len(points)) for name in AT}
    # Walk down the spine, blending into each next joint over its own portion of the back.
    share = np.ones(len(points))
    bone = 'head'
    for joint, half in zip(('head', 'neck_2', 'neck_1', 'chest', *(f'tail_{i}' for i in range(1, 7))),
                           (.23, .29, .32, .35, .34, .4, .42, .45, .5, .56)):
        if joint == 'tail_1':
            bone = 'pelvis'
        at = -AT[joint].y
        width = 1.33*half if SPECIES == 'yutyrannus' else scale*half
        passed = share*ramp(at+width, at-width, z)
        weights[bone] = share-passed
        share = passed
        bone = PARENT[joint] if at > 0 else joint
    weights[bone] = share
    # The corner of the mouth lies in front of the jaw joint.
    hinge = 2.43 if carno else 1.075 if light else -AT['jaw'].y
    corner = 2.13 if carno else 1.144 if light else AT['jaw'].z
    slope = .27 if carno or light else .21 if allo else .31 if bary else .25
    split = corner-slope*(z-hinge)
    jaw = ramp(hinge-.19*scale, hinge+.12*scale, z)*ramp(split+.065*scale, split-.035*scale, y)
    weights['jaw'] = weights['head']*jaw
    weights['head'] *= 1-jaw
    for side, sign in [('l', 1), ('r', -1)]:
        lateral = sign*x
        def limb(portion, segments):
            for w in weights.values():
                w *= 1-portion
            for name, blend in segments:
                weights[name+'_'+side] += portion*(1-blend)
                portion = portion*blend
        if bary:
            thigh = ramp(.12, .34, lateral)*ramp(2.36, 1.52, y)*ramp(.63, .26, abs(z))
            free = ramp(1.49, 1.31, y)*ramp(.82, .57, abs(z))
            arm = ramp(.24, .45, lateral)*ramp(2.28, 1.63, y)*ramp(.81, 1.31, z)
            elbow = ramp(1.66, 1.39, y-.42*(z-1.31))
            hand = ramp(1.61, 1.9, z-.37*(y-1.305))
        elif carno:
            thigh = ramp(.15, .425, lateral)*ramp(2.11, 1.34, y)*ramp(.62, .28, abs(z))
            free = ramp(1.23, 1.08, y)*ramp(.79, .54, abs(z))
            arm = ramp(.24, .34, lateral)*ramp(1.75, 1.39, y)*ramp(1.09, 1.32, z)
            elbow = ramp(1.46, 1.31, y)
            hand = ramp(1.34, 1.22, y-.41*(z-1.5))
        elif light:
            thigh = ramp(.062, .158, lateral)*ramp(.945, .67, y)*ramp(.272, .142, abs(z))
            free = ramp(.615, .54, y)*ramp(.258, .19, abs(z))
            arm = ramp(.157, .24, lateral)*ramp(1, .83, y)*ramp(.18, .283, z)
            elbow = ramp(.26, .386, lateral+.55*(z-.43))
            hand = ramp(.665, .816, z+.35*(lateral-.458))
        elif allo:
            thigh = ramp(.18, .5, lateral)*ramp(2.43, 1.48, y)*ramp(.69, .32, abs(z))
            free = ramp(1.47, 1.31, y)*ramp(.82, .59, abs(z))
            arm = ramp(.38, .575, lateral)*ramp(2.17, 1.73, y)*ramp(.72, .97, z)
            elbow = ramp(1.84, 1.55, y-.29*(z-1.06))
            hand = ramp(1.52, 1.23, y-.55*(z-1.33))
        else:
            thigh = ramp(.12, .66, lateral)*ramp(3.09, 1.51, y)*ramp(1.08, .44, abs(z-.08))
            free = ramp(1.58, 1.39, y)*ramp(1.15, .93, abs(z))
            arm = ramp(.52, .9, lateral)*ramp(2.91, 2.32, y)*ramp(1.42, 1.99, z)
            elbow = ramp(2.39, 2.04, y-.59*(z-1.97))
            hand = ramp(2.38, 2.68, z-.72*(y-2.08))
        ankle = y-.36*(z+AT['toes_l'].y if allo or light or carno else z)
        if light:
            # The sickle claw rises above the ankle and turns with the toes.
            ankle = np.minimum(ankle, .113-2.9*(z+.015))
        limb(np.maximum(thigh, free)*ramp(.005, .13*scale, lateral), [
            ('thigh', ramp(AT['shank_l'].z+.22*scale, AT['shank_l'].z-.22*scale, y)),
            ('shank', ramp(AT['hock_l'].z+.17*scale, AT['hock_l'].z-.17*scale, y)),
            ('hock', ramp(AT['toes_l'].z+.118*scale, AT['toes_l'].z-.036*scale, ankle)), ('toes', 0)])
        limb(arm, [('arm', elbow), ('forearm', hand), ('hand', 0)])
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .63*ramp(.095*scale, .25*scale, y)*ramp(hinge+.23*scale, hinge-.15*scale, z)
    rows = np.stack(list(weights.values()), axis=1)
    for _ in range(7):
        mean = np.zeros_like(rows)
        np.add.at(mean, src, rows[dst])
        rows += mix[:, None]*(mean/degree[:, None]-rows)
    rows[np.arange(len(points))[:, None], np.argsort(-rows, axis=1)[:, 4:]] = 0
    rows[rows < .012] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices]


def build():
    data = bpy.data.armatures.new(SPECIES)
    arm = bpy.data.objects.new(SPECIES, data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, at in AT.items():
        bone = data.edit_bones.new(name)
        bone.head = at
        bone.tail = at + Vector((0, .1, 0))
        if PARENT[name]:
            bone.parent = data.edit_bones[PARENT[name]]
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def make():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(HERE/'body.glb'), merge_vertices=False)
    imported = set(bpy.data.objects)-before
    body, = [o for o in imported if o.type == 'MESH']
    body.data.transform(body.matrix_world)
    body.parent = None
    body.matrix_world = Matrix.Identity(4)
    for other in imported-{body}:
        bpy.data.objects.remove(other, do_unlink=True)
    body.name = body.data.name = SPECIES+'_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get(SPECIES) or bpy.data.materials.new(SPECIES))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm
