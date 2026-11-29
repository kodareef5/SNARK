"""Fit NewDLC's wolf and its weighted skeleton to the two ages of the Miami dog."""
import math
import tempfile
import zipfile
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[3] / 'raw/newdlc/wolf/3dwolf_blend.zip'


def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def shape(p, form):
    x, y, z = p
    if form == 'wolf':
        return Vector((x, y, z + .012)) * .24
    head = smooth(-.72, -1.22, y) * smooth(1.72, 2.35, z)
    chest = math.exp(-((y + .57) / .64) ** 2) * smooth(.4, 1.6, z)
    ear = smooth(2.83, 3.23, z) * smooth(.11, .24, abs(x)) * smooth(-.66, -1.0, y)
    tail = smooth(1.46, 1.94, y) * smooth(1.15, 1.65, z)
    x *= (1.40 + .27 * chest + .39 * head) * (1 - .70 * tail)
    x += math.copysign(.11 * ear, x)
    z -= .37 * ear
    z -= tail * (.65 * (z - 1.85) + .26 * smooth(1.65, 3.60, y))
    y += .28 * max(0, -1.42 - y) * head
    y -= .42 * max(0, y - 1.5) * tail
    if form == 'pup':
        x *= .98 + .14 * head + .28 * (1 - smooth(.16, .55, z))
        y *= .85
        y -= .17 * head
        z = z * .81 + .31 * smooth(1.5, 2.65, z) + .12 * head * (z - 2.31)
    scale = .251 if form == 'pup' else .238
    return Vector((x * scale, (y - .43) * scale, (z + .012) * scale))


def ear_weight(p):
    x, y, z = p
    return smooth(2.77, 2.99, z) * smooth(.06, .20, abs(x)) * smooth(-.65, -.95, y)


def make(form):
    with tempfile.TemporaryDirectory() as temp:
        with zipfile.ZipFile(SOURCE) as source:
            blend = source.extract('dog2.blend', temp)
        with bpy.data.libraries.load(blend) as (available, chosen):
            chosen.objects = ['Armature', 'dog2']
        donor_arm, body = chosen.objects
        for obj in [donor_arm, body]:
            bpy.context.scene.collection.objects.link(obj)
        bpy.context.view_layer.update()
        arm_world = donor_arm.matrix_world.copy()
        mesh_world = body.matrix_world.copy()
        source_bones = {b.name: (arm_world @ b.head_local, b.parent.name if b.parent else None)
                        for b in donor_arm.data.bones}
        original = [mesh_world @ v.co for v in body.data.vertices]
        weights = [[(body.vertex_groups[w.group].name, w.weight) for w in v.groups if w.weight > 0]
                   for v in body.data.vertices]
        body.vertex_groups.clear()
        mesh = body.data.copy()
        bpy.data.objects.remove(body, do_unlink=True)
        bpy.data.objects.remove(donor_arm, do_unlink=True)

    scene = bpy.context.scene
    armature = bpy.data.armatures.new('Canine')
    rig = bpy.data.objects.new('Canine', armature)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for side, sign in [('Left', 1), ('Right', -1)]:
        source_bones[f'b_{side}Ear'] = (Vector((sign * .22, -1.16, 2.78)), 'b_Head')
    for name, (point, parent) in source_bones.items():
        bone = armature.edit_bones.new(name)
        bone.head = shape(point if name != 'b_Root' else source_bones['b_Hip'][0], form)
        bone.tail = bone.head + Vector((0, .03, 0))
        if parent:
            bone.parent = armature.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    body = bpy.data.objects.new('Coat', mesh)
    scene.collection.objects.link(body)
    body.parent = rig
    groups = {b.name: body.vertex_groups.new(name=b.name) for b in armature.bones}
    mesh.materials.clear()
    coat = bpy.data.materials.new('canine_coat')
    mesh.materials.append(coat)
    for i, point in enumerate(original):
        mesh.vertices[i].co = shape(point, form)
        for name, value in weights[i]:
            if name == 'b_Head':
                ear = ear_weight(point)
                if ear > 0:
                    groups['b_LeftEar' if point.x > 0 else 'b_RightEar'].add([i], value * ear, 'REPLACE')
                value *= 1 - ear
            if value > .00001:
                groups[name].add([i], value, 'REPLACE')
        if not weights[i]:
            groups['b_Head'].add([i], 1, 'REPLACE')
    for face in mesh.polygons:
        face.use_smooth = True
        face.material_index = 0
    if form == 'adult' or not (HERE / 'coat.png').is_file():
        from paint import paint
        paint(mesh, original, weights, SOURCE, HERE)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00002)
    # The source has separate fur cards and individual teeth inside the closed muzzle.
    unseen = set(bm.faces)
    while unseen:
        face = unseen.pop()
        shell = [face]
        for current in shell:
            for edge in current.edges:
                for neighbor in edge.link_faces:
                    if neighbor in unseen:
                        unseen.remove(neighbor)
                        shell.append(neighbor)
        if len(shell) < 300:
            bmesh.ops.delete(bm, geom=shell, context='FACES')
    edges = [e for e in bm.edges if e.is_boundary]
    if edges:
        bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    remaining = set(bm.faces)
    while remaining:
        shell = [remaining.pop()]
        for face in shell:
            for edge in face.edges:
                for neighbor in edge.link_faces:
                    if neighbor in remaining:
                        remaining.remove(neighbor)
                        shell.append(neighbor)
        volume = sum(f.verts[0].co.dot(f.verts[1].co.cross(f.verts[2].co)) for f in shell)
        if volume < 0:
            bmesh.ops.reverse_faces(bm, faces=shell)
    bm.to_mesh(mesh)
    bm.free()
    rig['canine_form'] = form
    modifier = body.modifiers.new('Canine skin', 'ARMATURE')
    modifier.object = rig
    mesh.update()
    from features import sculpt
    sculpt(rig, form, shape)
    return rig


if __name__ == '__main__':
    make('adult')
