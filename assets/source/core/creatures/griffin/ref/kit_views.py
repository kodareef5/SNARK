"""The kit's own model rendered by Blender from the review's cameras: blender -b --python ref/kit_views.py -- KIT.glb OUT

Each view of views.json is written as OUT/kit-<view>.png, with the kit's mesh, maps and clips as delivered, at the
kit's size. The key light stands over the camera's left shoulder, as the game's model view puts it.
"""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
glb, out = sys.argv[sys.argv.index('--') + 1:][:2]
out = Path(out)
out.mkdir(parents=True, exist_ok=True)
views = json.loads((HERE / 'views.json').read_text())

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
# A frame is a tick of the game, so a view's frame is the same moment in both.
scene.render.fps = 30
bpy.ops.import_scene.gltf(filepath=glb)
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x, scene.render.resolution_y = 1200, 900
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.74, .80, .82, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = .9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.2
sun.data.angle = math.radians(3)
scene.collection.objects.link(sun)
camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.sensor_fit = 'VERTICAL'
camera.data.angle = math.radians(40)
rig = next(o for o in scene.objects if o.type == 'ARMATURE')


def blender(p):
    """The game's frame (+Y up, +Z ahead) as Blender has it."""
    return Vector((p[0], -p[2], p[1]))


def pose(action, frame):
    rig.animation_data.action = None
    for track in rig.animation_data.nla_tracks:
        track.mute = True
    for bone in rig.pose.bones:
        bone.location, bone.rotation_quaternion, bone.scale = (0, 0, 0), (1, 0, 0, 0), (1, 1, 1)
    if action:
        rig.animation_data.action = bpy.data.actions[action]
        rig.animation_data.action_slot = rig.animation_data.action.slots[0]
    scene.frame_set(frame)


for name, view in views['views'].items():
    kit = views['poses'][view['pose']]
    pose(kit['kit'], kit['frame'])
    around, above = math.radians(view['around']), math.radians(view['above'])
    centre = [c / views['scale'] for c in view['centre']]
    radius = view['radius'] / views['scale']
    far = radius / math.sin(math.radians(20))
    eye = (centre[0] + far * math.sin(around) * math.cos(above), centre[1] + far * math.sin(above),
           centre[2] + far * math.cos(around) * math.cos(above))
    camera.location = blender(eye)
    camera.rotation_euler = (blender(centre) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.clip_start, camera.data.clip_end = max(.05, far - radius * 1.5), far + radius * 1.5
    light = Vector((math.sin(around) * .55 - math.cos(around) * .4, .75, math.cos(around) * .55 + math.sin(around) * .4))
    sun.rotation_euler = blender(light).to_track_quat('Z', 'Y').to_euler()
    scene.render.filepath = str(out / f'kit-{name}.png')
    bpy.ops.render.render(write_still=True)
    print(f'kit_views: {name}', flush=True)
