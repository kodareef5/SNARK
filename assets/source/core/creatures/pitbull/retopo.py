"""Build the placed proxy, the close quad skin, or its fitted anatomy in Blender."""

import json
from pathlib import Path
import sys

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place

ROOT = HERE.parents[4]
OUT = ROOT / 'var/pitbull'
RAW = ROOT / 'assets/raw/generated/pitbull-v2.glb'


def sculpt():
    blob = RAW.read_bytes()
    end = 20 + int.from_bytes(blob[12:16], 'little')
    doc = json.loads(blob[20:end])
    primitive = doc['meshes'][0]['primitives'][0]

    def array(index, dtype, width):
        acc = doc['accessors'][index]
        view = doc['bufferViews'][acc['bufferView']]
        offset = end + 8 + view.get('byteOffset', 0) + acc.get('byteOffset', 0)
        return np.frombuffer(blob, dtype, acc['count'] * width, offset).reshape(-1, width)

    vertices, weld = np.unique(array(primitive['attributes']['POSITION'], '<f4', 3), axis=0, return_inverse=True)
    points = place(vertices).astype('f4')
    tri = weld.ravel()[array(primitive['indices'], '<u4', 1)].reshape(-1, 3).astype('i4')
    return create('sculpt', points, tri)


def create(name, points, tri):
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co', points.ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.update(calc_edges=True)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def activate(obj):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)


def apply(obj, kind, **values):
    mod = obj.modifiers.new(kind, kind)
    for key, val in values.items():
        setattr(mod, key, val)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def proxy(obj):
    activate(obj)
    apply(obj, 'DECIMATE', ratio=40000 / len(obj.data.polygons))
    obj.data.polygons.foreach_set('use_smooth', np.ones(len(obj.data.polygons), bool))
    bpy.ops.export_scene.gltf(filepath=str(OUT / 'proxy.glb'), use_selection=True, export_materials='NONE')
    print('Proxy triangles',len(obj.data.polygons))


def quad(obj, count=4800):
    with np.load(OUT / 'solid.npz') as shell:
        body = create('body', shell['pos'], shell['tri'])
    activate(body)
    apply(body, 'DECIMATE', ratio=min(1., 45000 / len(body.data.polygons)))
    bpy.ops.object.quadriflow_remesh(target_faces=count, use_mesh_symmetry=False, smooth_normals=True, seed=7)
    if len(body.data.polygons) > 8000 or len(body.data.polygons) < 3000:
        raise RuntimeError(f'Unexpected remesh size {len(body.data.polygons)}')
    apply(body, 'SHRINKWRAP', target=obj, wrap_method='NEAREST_SURFACEPOINT')
    apply(body, 'SMOOTH', factor=.45, iterations=2)
    apply(body, 'SHRINKWRAP', target=obj, wrap_method='NEAREST_SURFACEPOINT')
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.new('coat'))
    obj.hide_set(True)
    obj.hide_render = True
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'quad.blend'), compress=True)


def complete():
    from anatomy import augment
    bpy.ops.wm.open_mainfile(filepath=str(OUT / 'joints.blend'))
    source = bpy.data.objects['sculpt']
    body, targets = augment(bpy.data.objects['body'], source)
    from quality import tune
    tune(body)
    from fit_contacts import leather_normals, settle
    settle(body, targets)
    tune(body)
    settle(body, targets, limits=True)
    tune(body)
    leather_normals(body, targets)
    bpy.data.objects.remove(source, do_unlink=True)
    body.name = 'body'
    activate(body)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'retopo.blend'), compress=True)


if __name__ == '__main__':
    action = sys.argv[-1]
    bpy.context.preferences.filepaths.file_preview_type = 'NONE'
    bpy.context.preferences.filepaths.save_version = 0
    OUT.mkdir(parents=True, exist_ok=True)
    if action == 'joints':
        from joints import fit
        bpy.ops.wm.open_mainfile(filepath=str(OUT / 'quad.blend'))
        fit(bpy.data.objects['body'], bpy.data.objects['sculpt'])
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'joints.blend'), compress=True)
    elif action == 'complete':
        complete()
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.preferences.filepaths.file_preview_type = 'NONE'
        {'quad': quad, 'proxy': proxy}[action](sculpt())
