"""Load fitted surfaces into Blender for the family pack's regular exporter."""
import json
import runpy
import sys

import bpy
import numpy as np


def blender(points):
    return points[..., [0, 2, 1]] * np.array([1, -1, 1], 'f4')


def build(folder, surfaces=None):
    surfaces = surfaces or folder
    family = json.loads((folder / 'landmarks.json').read_text())['family']
    native = folder.parent / family
    sys.path.insert(0, str(native))
    rig = runpy.run_path(str(native / 'rig.py'))['build']() or bpy.data.objects[family]
    if (folder / 'bind.json').is_file():
        bind = json.loads((folder / 'bind.json').read_text())
        bpy.ops.object.mode_set(mode='EDIT')
        bones = rig.data.edit_bones
        # An added joint copies its template's direction; a bind that lists parents sets every joint's.
        for name, template in bind.get('templates', {}).items():
            if name not in bones:
                source, bone = bones[template], bones.new(name)
                bone.head, bone.tail, bone.roll = source.head, source.tail, source.roll
        for name, parent in zip(bind['names'], bind.get('parent', []), strict=False):
            bones[name].parent = bones[bind['names'][parent]] if parent >= 0 else None
        for name, head, length in zip(bind['names'], bind['heads'], bind['lengths'], strict=True):
            bone = rig.data.edit_bones[name]
            direction, roll = bone.tail - bone.head, bone.roll
            bone.head = blender(np.asarray(head))
            bone.tail = bone.head + (direction if length is None else direction.normalized() * length)
            bone.roll = roll
        bpy.ops.object.mode_set(mode='OBJECT')
    material = bpy.data.materials.new('body')
    for level, path in enumerate(sorted(surfaces.glob('low[0-9].npz'))):
        if path.stem != f'low{level}':
            raise ValueError('Authored surface levels must be consecutive')
        with np.load(path) as low:
            name = folder.name + '_body' + (f'_LOD{level}' if level else '')
            mesh = bpy.data.meshes.new(name)
            tri = low['tri']
            mesh.from_pydata(blender(low['points']).tolist(), [], tri.tolist())
            mesh.update()
            obj = bpy.data.objects.new(name, mesh)
            bpy.context.collection.objects.link(obj)
            mesh.materials.append(material)
            uv = mesh.uv_layers.new(name='Surface')
            uv.data.foreach_set('uv', low['uv'].astype('f4').ravel())
            mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), bool))
            if 'normals' in low:
                normals = blender(low['normals'])
                if normals.ndim == 2:
                    attribute = mesh.attributes.new('custom_normal', 'FLOAT_VECTOR', 'POINT')
                    attribute.data.foreach_set('vector', normals.astype('f4').ravel())
                else:
                    mesh.normals_split_custom_set(normals.reshape(-1, 3).tolist())
            groups = [obj.vertex_groups.new(name=str(bone)) for bone in low['bones']]
            for i, (joints, weights) in enumerate(zip(low['joints'], low['weights'])):
                for joint, weight in zip(joints, weights):
                    if weight:
                        groups[joint].add([i], weight, 'REPLACE')
            obj.parent = rig
            obj.modifiers.new('Family rig', 'ARMATURE').object = rig
    if not (surfaces / 'low0.npz').is_file():
        raise FileNotFoundError('Prepare the close mesh before building this asset')
