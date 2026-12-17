"""Read the sculpt-facing corners and write the welded Blender mesh for the rigger."""

import os
import sys
from pathlib import Path

import bpy
import numpy as np

FOLDER = Path(__file__).resolve().parents[1]
WORK = FOLDER.parents[4] / 'var/pitbull'
sys.path.append(str(FOLDER))
from load_body import mark_uv_seams


def column(items, field, width, dtype='f4'):
    data = np.empty(len(items) * width, dtype)
    items.foreach_get(field, data)
    return data.reshape(-1, width)


def main():
    obj = bpy.data.objects['body']
    mesh = obj.data
    mesh.calc_loop_triangles()
    loops = column(mesh.loop_triangles, 'loops', 3, 'i4')
    faces = column(mesh.loop_triangles, 'polygon_index', 1, 'i4').ravel()
    vertices = column(mesh.loops, 'vertex_index', 1, 'i4').ravel()
    triangles = vertices[loops]
    pos = column(mesh.vertices, 'co', 3)
    native = {tuple(sorted(e.vertices)) for e in mesh.edges}
    edge_flags = np.array([[tuple(sorted((v[j - 2], v[j - 1]))) in native for j in range(3)] for v in triangles])
    roles = np.array([mesh.materials[p.material_index].name for p in mesh.polygons])[faces]
    groups = {}
    for group in obj.vertex_groups:
        weights = np.zeros(len(pos), 'f4')
        for v in mesh.vertices:
            for member in v.groups:
                if member.group == group.index:
                    weights[v.index] = member.weight
        groups[group.name] = weights
    if sys.argv[-1] == 'extract':
        seam = [tuple(e.vertices) for e in mesh.edges if e.use_seam]
        np.savez(WORK / 'surface.npz', pos=pos, tri=triangles, polygon=faces, role=roles, seam=seam, **groups)
        return

    uv = np.load(WORK / 'corners.npy')
    # Blender owns one corner per polygon vertex, including when a quad is tessellated.
    ngons = {p.index for p in mesh.polygons if len(p.vertices) > 4}
    if ngons or not np.allclose(uv.reshape(-1, 2)[np.unique(loops, return_index=True)[1]][loops], uv):
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(mesh)
        uv_layer = bm.loops.layers.uv.verify()
        bm.verts.ensure_lookup_table()
        bm.faces.ensure_lookup_table()
        # Preserve hand-placed seams on tessellation diagonals by splitting just those quads.
        conflicts = set(ngons)
        assigned = {}
        for i, loop in enumerate(loops):
            for j, corner in enumerate(loop):
                coords = tuple(uv[i, j])
                if corner in assigned and assigned[corner] != coords:
                    conflicts.add(int(faces[i]))
                assigned[corner] = coords
        source_faces = list(bm.faces)
        for index in sorted(conflicts):
            polygon = source_faces[index]
            rows = np.where(faces == index)[0]
            mat = polygon.material_index
            bm.faces.remove(polygon)
            for i in rows:
                face = bm.faces.new([bm.verts[v] for v in triangles[i]])
                face.material_index = mat
                face.smooth = True
                for j, loop in enumerate(face.loops):
                    loop[uv_layer].uv = uv[i, j]
        bm.to_mesh(mesh)
        bm.free()
        mesh.calc_loop_triangles()

    layer = mesh.uv_layers.active or mesh.uv_layers.new(name='Surface')
    # Look corners up by winding so the bake, Mikk frames and export use the same diagonal.
    corner_rows = {}
    for i, t in enumerate(triangles):
        for j in range(3):
            key = tuple(np.roll(t, -j))
            corner_rows[key] = (i, j)
    bake_normal = np.zeros((*triangles.shape, 3), 'f4')
    bake_tangent = np.zeros((*triangles.shape, 4), 'f4')
    ordered = []
    for t in mesh.loop_triangles:
        i, start = corner_rows[tuple(t.vertices)]
        for j, loop in enumerate(t.loops):
            k = (start + j) % 3
            layer.data[loop].uv = uv[i, k]
            ordered.append((loop, i, k))

    mark_uv_seams(mesh)
    mesh.calc_tangents(uvmap=layer.name)
    normals = column(mesh.corner_normals, 'vector', 3)
    tangents = column(mesh.loops, 'tangent', 3)
    signs = column(mesh.loops, 'bitangent_sign', 1)
    loop, i, j = np.asarray(ordered).T
    bake_normal[i, j] = normals[loop]
    bake_tangent[i, j, :3] = tangents[loop]
    bake_tangent[i, j, 3:] = signs[loop]
    uv[:, :, 1] = 1 - uv[:, :, 1]
    np.savez(WORK / 'atlas.npz', pos=pos, tri=triangles, normal=bake_normal,
             tangent=bake_tangent, uv=uv, role=roles, edge_flags=edge_flags, **groups)

    mesh.materials.clear()
    mat = bpy.data.materials.get('pitbull') or bpy.data.materials.new('pitbull')
    mesh.materials.append(mat)
    mat.use_nodes = True
    graph = mat.node_tree
    shader = graph.nodes.get('Principled BSDF')
    for kind in ('base', 'normal', 'packed'):
        filename = 'pitbull_' + kind + '.png'
        path = FOLDER / 'tex' / filename
        image = bpy.data.images.load(str(path), check_existing=True) if path.exists() else bpy.data.images.new(filename, 1, 1)
        image.source = 'FILE'
        image.filepath = '//' + os.path.relpath(path, WORK)
        image.colorspace_settings.name = 'sRGB' if kind == 'base' else 'Non-Color'
        node = graph.nodes.new('ShaderNodeTexImage')
        node.image = image
        if kind == 'base':
            graph.links.new(node.outputs['Color'], shader.inputs['Base Color'])
        elif kind == 'normal':
            convert = graph.nodes.new('ShaderNodeNormalMap')
            graph.links.new(node.outputs['Color'], convert.inputs['Color'])
            graph.links.new(convert.outputs['Normal'], shader.inputs['Normal'])
        else:
            split = graph.nodes.new('ShaderNodeSeparateColor')
            graph.links.new(node.outputs['Color'], split.inputs['Color'])
            graph.links.new(split.outputs['Green'], shader.inputs['Roughness'])
            graph.links.new(split.outputs['Blue'], shader.inputs['Metallic'])
    for other in list(bpy.context.scene.objects):
        if other != obj:
            bpy.data.objects.remove(other, do_unlink=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(WORK / 'body.blend'), compress=True)


if __name__ == '__main__':
    main()
