"""Load the armature-free glTF and restore its scalar rig hints as Blender groups."""

from pathlib import Path

import bpy


def mark_uv_seams(mesh):
    """Expose the atlas cuts as editable Blender seams."""
    layer = mesh.uv_layers.active
    pairs = {}
    for polygon in mesh.polygons:
        loops = list(polygon.loop_indices)
        for i, j in zip(loops, loops[1:] + loops[:1]):
            corner = mesh.loops[i]
            a, b = layer.data[i].uv[:], layer.data[j].uv[:]
            pair = (a, b) if corner.vertex_index < mesh.loops[j].vertex_index else (b, a)
            previous = pairs.setdefault(corner.edge_index, pair)
            if pair != previous:
                mesh.edges[corner.edge_index].use_seam = True


def load(path=None):
    path = path or Path(__file__).resolve().with_name('body.glb')
    bpy.ops.import_scene.gltf(filepath=str(path), merge_vertices=True)
    obj = next(o for o in bpy.context.selected_objects if o.type == 'MESH')
    for attribute in list(obj.data.attributes):
        if attribute.name.upper().startswith('_HINT_'):
            group = obj.vertex_groups.new(name=attribute.name[6:].lower())
            for i, value in enumerate(attribute.data):
                if value.value > 0:
                    group.add([i], value.value, 'REPLACE')
            obj.data.attributes.remove(attribute)
    mark_uv_seams(obj.data)
    return obj
