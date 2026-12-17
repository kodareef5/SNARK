"""Bind the Argentavis's game body (body.glb, from unwrap.py) to its skeleton. The first script of the art build."""

from pathlib import Path

import bpy
from mathutils import Matrix

from rig import RIG, build
from skin import bind

HERE = Path(__file__).resolve().parent
BODY = 'argentavis_body'


def load():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(HERE / 'body.glb'), merge_vertices=False)
    imported = set(bpy.data.objects) - before
    meshes = [o for o in imported if o.type == 'MESH']
    if len(meshes) != 1:
        raise ValueError(f'body.glb should hold one mesh, not {len(meshes)}')
    obj = meshes[0]
    obj.data.transform(obj.matrix_world)
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    for other in imported - {obj}:
        bpy.data.objects.remove(other, do_unlink=True)
    obj.name = obj.data.name = BODY
    span = max(v.co.x for v in obj.data.vertices) - min(v.co.x for v in obj.data.vertices)
    if not 7.2 < span < 7.8:
        raise ValueError(f'Expected the 7.5 m spread wings, got {span:.2f} m')
    material = bpy.data.materials.get('argentavis') or bpy.data.materials.new('argentavis')
    obj.data.materials.clear()
    obj.data.materials.append(material)
    return obj


def make():
    obj = load()
    arm = build()
    bind(obj, arm)
    return arm, obj


if __name__ == '__main__':
    make()
