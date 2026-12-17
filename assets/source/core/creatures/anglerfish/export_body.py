"""Export the selected diagonals and keep the editable quad cage for the rig."""

import os
from pathlib import Path
import sys

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from load_body import body_io
from mesh_io import HERE, HINTS, OUT, surface_attributes, write_mesh


def mesh_object(name, positions, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(positions.tolist(), [], [list(f[f >= 0]) for f in faces], shade_flat=False)
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def material():
    mat = bpy.data.materials.new('anglerfish')
    mat.use_nodes = True
    tree = mat.node_tree
    shader = tree.nodes.get('Principled BSDF')
    for kind in ('base', 'packed', 'normal'):
        filename = f'anglerfish_{kind}.png'
        image = bpy.data.images.new(filename, 1, 1)
        image.source = 'FILE'
        image.filepath = '//' + os.path.relpath(HERE / 'tex' / filename, OUT)
        image.colorspace_settings.name = 'sRGB' if kind == 'base' else 'Non-Color'
        node = tree.nodes.new('ShaderNodeTexImage')
        node.image = image
        if kind == 'base':
            tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
        elif kind == 'normal':
            convert = tree.nodes.new('ShaderNodeNormalMap')
            tree.links.new(node.outputs['Color'], convert.inputs['Color'])
            tree.links.new(convert.outputs['Normal'], shader.inputs['Normal'])
        else:
            split = tree.nodes.new('ShaderNodeSeparateColor')
            tree.links.new(node.outputs['Color'], split.inputs['Color'])
            tree.links.new(split.outputs['Green'], shader.inputs['Roughness'])
            tree.links.new(split.outputs['Blue'], shader.inputs['Metallic'])
    return mat


def field(collection, name, width):
    out = np.empty((len(collection), width), 'f4')
    collection.foreach_get(name, out.ravel())
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    geo = np.load(OUT / 'geometry.npz')
    layout = np.load(OUT / 'corners.npz')
    pos, tri = geo['positions'].astype('f4'), layout['tri']
    face, corner, uv = layout['face'], layout['corner'], layout['uv']
    body = mesh_object('body', pos, geo['faces'])
    body.data.materials.append(material())
    corners = np.zeros((*geo['faces'].shape, 2), dtype='f4')
    corners[face[:, None], corner] = uv
    body.data.uv_layers.new(name='Surface').uv.foreach_set('vector', corners[geo['faces'] >= 0].ravel())
    body_io.mark_uv_seams(body.data)
    groups = {}
    for name in HINTS:
        weights = np.zeros(len(pos), 'f4')
        if name == 'jaw_hint':
            weights[:] = geo['jaw']
        else:
            verts = geo['faces'][geo['parts'] == name].ravel()
            weights[verts[verts >= 0]] = 1
        if not weights.any():
            raise ValueError(f'The body lacks {name}')
        groups[name] = weights
        group = body.vertex_groups.new(name=name)
        for v in np.flatnonzero(weights):
            group.add([int(v)], weights[v], 'REPLACE')
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.context.preferences.filepaths.file_preview_type = 'NONE'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'body.blend'), compress=True)
    shell = mesh_object('triangles', pos, tri).data
    normals = field(body.data.vertices, 'normal', 3)
    shell.normals_split_custom_set_from_vertices(normals)
    shell.uv_layers.new(name='Surface').uv.foreach_set('vector', uv.ravel())
    shell.calc_tangents(uvmap='Surface')
    normal = field(shell.corner_normals, 'vector', 3).reshape(-1, 3, 3)
    tangent = np.column_stack((field(shell.loops, 'tangent', 3), field(shell.loops, 'bitangent_sign', 1)))
    uv[:, :, 1] = 1 - uv[:, :, 1]
    atlas = dict(pos=pos, tri=tri, role=geo['parts'][face], uv=uv, normal=normal,
                 tangent=tangent.reshape(-1, 3, 4), **groups)
    np.savez(OUT / 'atlas-pending.npz', **atlas)
    (OUT / 'atlas-pending.npz').replace(OUT / 'atlas.npz')
    attrs, indices = surface_attributes(atlas)
    write_mesh(HERE / 'body.glb', attrs, indices)
    print(f'{len(indices)} triangles, {len(attrs["POSITION"])} vertices after UV and shading splits')


if __name__ == '__main__':
    main()
