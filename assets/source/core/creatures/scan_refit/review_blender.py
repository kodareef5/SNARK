"""Render the generated surface with its embedded glTF maps and the pack camera."""
import json
import sys
from math import cos, radians, sin
from pathlib import Path

import bpy
from mathutils import Vector
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from source import read_glb
from frill_fit import straightened_reference


def blender_points(values):
    out = np.ascontiguousarray(values[:, [0, 2, 1]], dtype='f4')
    out[:, 1] *= -1
    return out


def make_surface(points, tri, uv):
    mesh = bpy.data.meshes.new('Generated scan')
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co', blender_points(points).ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), dtype=bool))
    mesh.update(calc_edges=True)
    uv = uv.copy()
    uv[:, 1] = 1 - uv[:, 1]
    mesh.uv_layers.new(name="Scan").uv.foreach_set('vector', uv[tri].ravel())
    obj = bpy.data.objects.new('Generated scan', mesh)
    bpy.context.scene.collection.objects.link(obj)
    return mesh


def material(images, out):
    mat = bpy.data.materials.new('HY 3D')
    mat.use_nodes = True
    nodes, connect = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes.get('Principled BSDF')
    colours = {}
    for role, image in images.items():
        path = out / ('input-' + role + '.jpg')
        path.write_bytes(image)
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(str(path))
        tex.image.colorspace_settings.name = 'sRGB' if role == 'base' else 'Non-Color'
        colours[role] = tex.outputs['Color']
    connect(colours['base'], shader.inputs['Base Color'])
    sep = nodes.new('ShaderNodeSeparateColor')
    connect(colours['packed'], sep.inputs[0])
    connect(sep.outputs['Green'], shader.inputs['Roughness'])
    connect(sep.outputs['Blue'], shader.inputs['Metallic'])
    normal = nodes.new('ShaderNodeNormalMap')
    connect(colours['normal'], normal.inputs['Color'])
    connect(normal.outputs[0], shader.inputs['Normal'])
    return mat


def area(name, energy, size):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = energy
    data.shape = 'DISK'
    data.size = size
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def frame(camera, key, fill, shot):
    a, e = radians(shot['around']), radians(shot['above'])
    target = Vector(blender_points(np.array([shot['centre']]))[0])
    direction = Vector((sin(a) * cos(e), -cos(a) * cos(e), sin(e)))
    camera.location = target + shot['distance'] * direction
    camera.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()
    for light, front, up, left in [(key, .55, .75, .4), (fill, .12, .4, -.82)]:
        direction = Vector((sin(a) * front - cos(a) * left, -(cos(a) * front + sin(a) * left), up))
        light.location = target + 8 * direction
        light.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()


def pose(points, normals, joints, weights, matrices):
    positions, directions = np.zeros_like(points), np.zeros_like(normals)
    for start in range(0, len(points), 32768):
        sl = slice(start, start + 32768)
        m = np.einsum('nk,nkij->nij', weights[sl], matrices[joints[sl]])
        linear = m[:, :, :3]
        positions[sl] = np.einsum('nij,nj->ni', linear, points[sl]) + m[:, :, 3]
        directions[sl] = np.linalg.solve(linear.transpose(0, 2, 1), normals[sl, :, None])[:, :, 0]
    directions /= np.maximum(1.e-12, np.linalg.norm(directions, axis=1, keepdims=True))
    return positions, directions


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    scratch, glb, species = map(Path, args[:3])
    out = scratch / 'review'
    plan = json.loads((out / 'shots.json').read_text())
    placement = json.loads((out / 'placement.json').read_text())
    landmarks = json.loads((species / 'landmarks.json').read_text())
    axes = np.array(landmarks['axes'], dtype='f4')
    source = read_glb(glb)
    raw = (source['points'] @ axes.T * placement['scale'] + np.array(placement['offset'], 'f4')).astype('f4')
    raw_normals = source['normals'] @ axes.T
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = make_surface(raw, source['tri'], source['uv'])
    mesh.materials.append(material(source['images'], out))
    del source
    with np.load(scratch / 'high.npz') as d:
        points, normals, joints, weights = (d[k] for k in ('points', 'normals', 'joints', 'weights'))
    if landmarks.get('posture'):
        raw, raw_normals = straightened_reference(landmarks, plan['rig'], raw, raw_normals,
                                                  joints, weights, placement['scale'], placement['offset'])
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 8
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.render.film_transparent = True
    scene.render.resolution_x = plan['width']
    scene.render.resolution_y = plan['height']
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Studio')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (.42, .44, .46, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = .65
    camera_data = bpy.data.cameras.new('Review camera')
    camera = bpy.data.objects.new('Review camera', camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera_data.sensor_fit = 'VERTICAL'
    camera_data.angle_y = plan['fovY']
    key, fill = area('Key', 1000, 6.5), area('Fill', 450, 8)
    previous = None
    for shot in plan['shots']:
        if len(args) > 3 and shot['name'] not in args[3:]:
            continue
        original = shot['name'] in ('profile', 'quarter', 'head', 'frill-side', 'frill-above')
        state = 'raw' if original else (shot['clip'], shot['frame'])
        if state != previous:
            xyz, n = (raw, raw_normals) if original else pose(points, normals, joints, weights, np.array(shot['matrices'], 'f4').reshape(-1, 3, 4))
            mesh.vertices.foreach_set('co', blender_points(xyz).ravel())
            mesh.normals_split_custom_set_from_vertices(blender_points(n))
            mesh.update()
            previous = state
        frame(camera, key, fill, shot)
        scene.render.filepath = str(out / (shot['name'] + '-high.png'))
        print('Rendering', shot['name'], flush=True)
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
