"""Rigs the converted XF-51 (jet.glb, made by convert.py) on the bones of content/vehicles/jet-rig.json: each object is
one bone's part, named `<bone>` or `<bone>__<what>`, every vertex of it on that bone."""

import json
import sys
from pathlib import Path

import bmesh
import bpy

folder = Path(__file__).resolve().parent
sys.path.insert(0, str(folder))
import layout


def footwell():
    # Each cross section follows the canopy sill and tapers underneath the pilot's feet.
    sections = [(3.42, .45, 2.47, 1.82), (3.75, .49, 2.32, 1.62),
                (4.55, .49, 2.31, 1.48), (5.10, .43, 2.34, 1.48), (5.36, .36, 2.34, 1.65)]
    vertices, faces = [], []

    def shell(inside):
        rings = []
        for i, (ahead, width, sill, floor) in enumerate(sections):
            if inside:
                ahead += .045 if i == 0 else -.045 if i == len(sections) - 1 else 0
                width -= .045
                floor += .055
            profile = [(-width, sill), (-.91 * width, floor + .14), (-.65 * width, floor),
                       (.65 * width, floor), (.91 * width, floor + .14), (width, sill)]
            rings.append(list(range(len(vertices), len(vertices) + len(profile))))
            vertices.extend((x, -ahead, up) for x, up in profile)
        panels = [rings[0][::-1], rings[-1]]
        for rear, front in zip(rings, rings[1:]):
            for k in range(len(rear) - 1):
                panels.append([rear[k], rear[k + 1], front[k + 1], front[k]])
        faces.extend(face[::-1] if inside else face for face in panels)
        return [ring[0] for ring in rings] + [ring[-1] for ring in reversed(rings)]

    outer = shell(False)
    outside_faces = len(faces)
    inner = shell(True)
    for i in range(len(outer)):
        j = (i + 1) % len(outer)
        faces.append([outer[i], outer[j], inner[j], inner[i]])
    mesh = bpy.data.meshes.new("Footwell")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    mesh.materials.append(bpy.data.materials["paint"])
    uv = mesh.uv_layers.new(name="UVMap")
    for face in mesh.polygons:
        for loop in face.loop_indices:
            x, y, z = mesh.vertices[mesh.loops[loop].vertex_index].co
            if face.index < outside_faces and abs(face.normal.x) > .4:
                texel = layout.side(z, y)
            else:
                across = x if abs(face.normal.x) < .7 else y + 4.4
                along = z - 2 if abs(face.normal.z) < .7 else y + 4.4
                texel = layout.patch("cockpit", .5 + .35 * across, .5 + .35 * along)
            uv.data[loop].uv = texel
    triangles = bmesh.new()
    triangles.from_mesh(mesh)
    bmesh.ops.triangulate(triangles, faces=triangles.faces[:])
    triangles.to_mesh(mesh)
    triangles.free()
    obj = bpy.data.objects.new("chassis__footwell", mesh)
    bpy.context.collection.objects.link(obj)


rig = json.loads((folder.parents[4] / "content/vehicles/jet-rig.json").read_text())
bpy.ops.import_scene.gltf(filepath=str(folder / "jet.glb"))
footwell()
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
arm = bpy.data.armatures.new("XF-51")
skeleton = bpy.data.objects.new("XF-51", arm)
bpy.context.collection.objects.link(skeleton)
bpy.context.view_layer.objects.active = skeleton
bpy.ops.object.mode_set(mode="EDIT")
for name, (x, y, z) in rig["pivots"].items():
    b = arm.edit_bones.new(name)
    b.head, b.tail = (x, -z, y), (x, -z, y + 0.1)
for name in rig["pivots"]:
    if name != "chassis":
        arm.edit_bones[name].parent = arm.edit_bones[rig["parents"].get(name, "chassis")]
bpy.ops.object.mode_set(mode="OBJECT")
for obj in meshes:
    bone = obj.name.split("__", 1)[0].split(".", 1)[0]
    if bone not in rig["pivots"]:
        raise ValueError(f"no bone for the part {obj.name}")
    obj.vertex_groups.new(name=bone).add(list(range(len(obj.data.vertices))), 1, "REPLACE")
    obj.parent = skeleton
    obj.modifiers.new("XF-51", "ARMATURE").object = skeleton
