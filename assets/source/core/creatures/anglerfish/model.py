"""Bind the placed body and its textured levels to the swimming skeleton."""

from pathlib import Path

import bpy
from mathutils import Matrix

from distance import save_levels
from rig import build
from skin import bind

HERE = Path(__file__).resolve().parent
REVIEW = HERE.parents[4] / 'var/anglerfish'


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path), merge_vertices=False)
    imported = set(bpy.data.objects) - before
    meshes = [obj for obj in imported if obj.type == 'MESH']
    for obj in meshes:
        world = obj.matrix_world.copy()
        obj.parent = None
        obj.data.transform(world)
        obj.matrix_world = Matrix.Identity(4)
        for attr in list(obj.data.attributes):
            if attr.name.upper().startswith('_HINT_'):
                group = obj.vertex_groups.new(name=attr.name[6:].lower())
                for i, value in enumerate(attr.data):
                    if value.value > 0:
                        group.add([i], value.value, 'REPLACE')
                obj.data.attributes.remove(attr)
    for obj in imported - set(meshes):
        bpy.data.objects.remove(obj, do_unlink=True)
    return meshes


def preview_surface(obj):
    # A flat swatch per part keeps four-weight skinning visible on the UV-free proxy.
    mesh = obj.data
    uv = mesh.uv_layers.new(name='Proxy swatches')
    bulb = obj.vertex_groups['lure'].index
    for face in mesh.polygons:
        normal = face.normal
        axis = max(range(3), key=lambda k: abs(normal[k]))
        u, v = (axis + 1) % 3, (axis + 2) % 3
        sign = 1 if normal[axis] >= 0 else -1
        bulb_weight = sum(g.weight for i in face.vertices for g in mesh.vertices[i].groups if g.group == bulb)
        centre = .75 if bulb_weight > len(face.vertices) / 2 else .25
        for i in face.loop_indices:
            point = mesh.vertices[mesh.loops[i].vertex_index].co
            uv.data[i].uv = (centre + sign * point[u] * .09, .5 + point[v] * .16)
    for name, body, lure in [('base', (.23, .32, .38), (.76, .86, .87)),
                             ('regions', (0, 0, 0), (1, 0, 1))]:
        picture = bpy.data.images.new('Proxy ' + name, width=64, height=64, alpha=False)
        picture.pixels = [c for _ in range(64) for x in range(64)
                          for c in (*(lure if x >= 32 else body), 1)]
        picture.filepath_raw = str(REVIEW / ('proxy_' + name + '.png'))
        picture.file_format = 'PNG'
        picture.save()
        bpy.data.images.remove(picture)


def make():
    body = HERE / 'body.glb'
    proxy = not body.exists()
    meshes = load(REVIEW / 'proxy.glb' if proxy else body)
    if not meshes:
        raise ValueError('The placed anglerfish has no mesh')
    length = max(v.co.y for o in meshes for v in o.data.vertices) - min(v.co.y for o in meshes for v in o.data.vertices)
    if not 3 <= length <= 3.6:
        raise ValueError(f'Expected a placed three-metre anglerfish, got {length:.3f} m with lure')
    if proxy:
        meshes[0].name = 'anglerfish_body'
    else:
        for level in range(1, 4):
            meshes.extend(load(HERE / f'body_LOD{level}.glb'))
    arm = build()
    material = bpy.data.materials.get('anglerfish') or bpy.data.materials.new('anglerfish')
    for obj in meshes:
        obj.data.materials.clear()
        obj.data.materials.append(material)
        for face in obj.data.polygons:
            face.material_index = 0
            face.use_smooth = True
        bind(obj, arm)
        if proxy:
            preview_surface(obj)
        obj.parent = arm
        obj.modifiers.new('Anglerfish skin', 'ARMATURE').object = arm
    if not proxy:
        save_levels(HERE, arm, load)
    return arm


if __name__ == '__main__':
    make()
