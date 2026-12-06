"""Keep the delivery's four influences and split normals across the atlas seams."""
import bpy
from rig import B, METRES, bone_name, source
from seal import close_mouth


def build(src=None, name='carbonemys_body', body_material='razorback'):
    src = src or source()
    positions, normals, triangles, coords, sections, skin = [], [], [], [], [], []
    joints = src.doc['skins'][0]['joints']
    vertex_ids = {}
    for prim in src.doc['meshes'][0]['primitives']:
        attrs = {key: src.values(index) for key, index in prim['attributes'].items()}
        indices = src.values(prim['indices']).reshape(-1, 3)
        material = prim['material']
        local = {}
        for face in indices:
            verts = []
            for vi in face:
                if vi not in local:
                    pos = tuple(round(float(value), 7) for value in attrs['POSITION'][vi])
                    # Exported UV and normal seams duplicate a single skinned point.
                    weights = tuple((bone_name(src.nodes[joints[j]]['name']), float(w))
                                    for j, w in zip(attrs['JOINTS_0'][vi], attrs['WEIGHTS_0'][vi]) if w > 0)
                    key = pos, weights
                    if key not in vertex_ids:
                        vertex_ids[key] = len(positions)
                        positions.append(B(pos) * METRES)
                        skin.append(weights)
                    local[vi] = vertex_ids[key]
                verts.append(local[vi])
                normals.append(B(attrs['NORMAL'][vi]))
                if material in (1, 3):
                    coords.append((.25 if material == 1 else .75, .5))
                else:
                    u, v = attrs['TEXCOORD_0'][vi]
                    coords.append((u, 1-v))
            if len({tuple(positions[v]) for v in verts}) < 3:
                del normals[-3:], coords[-3:]
                continue
            triangles.append(verts)
            sections.append(1 if material == 3 else material)
    close_mouth(positions, skin, triangles, coords, normals, sections)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(positions, [], triangles)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for material in (body_material, 'mouth_lining', 'socket_scutes'):
        mesh.materials.append(bpy.data.materials.get(material) or bpy.data.materials.new(material))
    uv = mesh.uv_layers.new(name='Surface')
    uv.data.foreach_set('uv', [channel for pair in coords for channel in pair])
    mesh.polygons.foreach_set('material_index', sections)
    mesh.polygons.foreach_set('use_smooth', [True] * len(triangles))
    mesh.normals_split_custom_set(normals)
    groups = {bone.name: obj.vertex_groups.new(name=bone.name)
              for bone in bpy.data.objects['carbonemys'].data.bones}
    for index, weights in enumerate(skin):
        for name, weight in weights:
            groups[name].add([index], weight, 'REPLACE')
    obj.parent = bpy.data.objects['carbonemys']
    obj.modifiers.new('Deform', 'ARMATURE').object = obj.parent


if __name__ == '__main__':
    build()
