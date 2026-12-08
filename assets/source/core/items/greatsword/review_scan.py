"""Render the lengthened scan with its own maps from each review camera: blender -b --python review_scan.py -- SCRATCH SCAN.

Reads SCRATCH/high.npz (shape.py) and SCRATCH/review/shots.json (review.ts); writes SCRATCH/review/<shot>-scan.png.
"""
import json
from math import cos, radians, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'creatures' / 'scan_refit'))
from source import read_glb  # noqa: E402


def blender(points):
    return np.ascontiguousarray(points[..., [0, 2, 1]] * np.array([1, -1, 1]), dtype='f4')


def surface(points, tri, uv):
    mesh = bpy.data.meshes.new('scan')
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co', blender(points).ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), bool))
    mesh.update(calc_edges=True)
    uv = uv.astype('f4').copy()
    uv[:, 1] = 1 - uv[:, 1]
    mesh.uv_layers.new(name='Scan').uv.foreach_set('vector', uv[tri].ravel())
    obj = bpy.data.objects.new('scan', mesh)
    bpy.context.scene.collection.objects.link(obj)
    return mesh


def material(images, folder):
    mat = bpy.data.materials.new('HY 3D')
    mat.use_nodes = True
    nodes, connect = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes.get('Principled BSDF')
    maps = {}
    for role, data in images.items():
        path = folder / f'input-{role}.jpg'
        path.write_bytes(data)
        node = nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images.load(str(path))
        node.image.colorspace_settings.name = 'sRGB' if role == 'base' else 'Non-Color'
        maps[role] = node.outputs['Color']
    connect(maps['base'], shader.inputs['Base Color'])
    split = nodes.new('ShaderNodeSeparateColor')
    connect(maps['packed'], split.inputs[0])
    connect(split.outputs['Green'], shader.inputs['Roughness'])
    connect(split.outputs['Blue'], shader.inputs['Metallic'])
    bump = nodes.new('ShaderNodeNormalMap')
    connect(maps['normal'], bump.inputs['Color'])
    connect(bump.outputs[0], shader.inputs['Normal'])
    return mat


def light(name, energy, size):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy, data.shape, data.size = energy, 'DISK', size
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def aim(camera, key, fill, shot):
    """The pack's camera (tools/snap.ts ModelView.draw), and its key light toward the camera, up and to its left."""
    a, e = radians(shot['around']), radians(shot['above'])
    target = Vector(blender(np.array(shot['centre'], 'f8')))
    toward = Vector((sin(a) * cos(e), -cos(a) * cos(e), sin(e)))
    camera.location = target + shot['distance'] * toward
    camera.rotation_euler = (-toward).to_track_quat('-Z', 'Y').to_euler()
    reach = max(8, 2 * shot['distance'])
    for lamp, front, up, left in [(key, .55, .75, .4), (fill, .12, .4, -.82)]:
        toward = Vector((sin(a) * front - cos(a) * left, -(cos(a) * front + sin(a) * left), up))
        lamp.location = target + reach * toward
        lamp.rotation_euler = (-toward).to_track_quat('-Z', 'Y').to_euler()
        lamp.data.energy = (1000 if lamp is key else 450) * (reach / 8) ** 2
        lamp.data.size = (6.5 if lamp is key else 8) * reach / 8


def main():
    scratch, scan = map(Path, sys.argv[sys.argv.index('--') + 1:][:2])
    out = scratch / 'review'
    plan = json.loads((out / 'shots.json').read_text())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with np.load(scratch / 'high.npz') as high:
        mesh = surface(high['points'], high['tri'], high['uv'])
    mesh.materials.append(material(read_glb(scan)['images'], out))
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = plan['width'], plan['height']
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Studio')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (.42, .44, .46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = .65
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.sensor_fit = 'VERTICAL'
    camera.data.clip_start, camera.data.clip_end = .05, 500
    key, fill = light('key', 1000, 6.5), light('fill', 450, 8)
    for shot in plan['shots']:
        aim(camera, key, fill, shot)
        camera.data.angle_y = shot['fovY']
        scene.render.filepath = str(out / f"{shot['name']}-scan.png")
        print('render', shot['name'], flush=True)
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
