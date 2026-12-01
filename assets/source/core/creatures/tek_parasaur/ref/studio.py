"""Render the portable Tek Parasaur in a daylight studio. Run with blender -b -P studio.py -- MODEL OUTPUT."""
from pathlib import Path
import sys

import bpy
from mathutils import Vector

model, output = map(Path, sys.argv[sys.argv.index('--') + 1:])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(model.resolve()))
scene = bpy.context.scene
rig = next(obj for obj in scene.objects if obj.type == 'ARMATURE')
for track in rig.animation_data.nla_tracks:
    track.mute = True
rig.animation_data.action = bpy.data.actions.get('idle')
scene.frame_set(4)
body = next(obj for obj in scene.objects if obj.type == 'MESH')
deps = bpy.context.evaluated_depsgraph_get()
posed = body.evaluated_get(deps)
bottom = min((posed.matrix_world @ v.co).z for v in posed.data.vertices)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,bottom-.004))
floor = bpy.data.materials.new('Slate cyclorama')
floor.use_nodes = True
shader = floor.node_tree.nodes.get('Principled BSDF')
shader.inputs['Base Color'].default_value = (.045,.066,.071,1)
shader.inputs['Roughness'].default_value = .75
bpy.context.object.data.materials.append(floor)
scene.world = bpy.data.worlds.new('Skylight')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = (.31,.39,.45,1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value = .30

def aim(obj, point):
    obj.rotation_euler = (Vector(point) - obj.location).to_track_quat('-Z','Y').to_euler()

def softbox(name, location, target, power, color, width, height):
    lamp = bpy.data.lights.new(name, 'AREA')
    lamp.energy, lamp.color, lamp.shape = power, color, 'RECTANGLE'
    lamp.size, lamp.size_y = width, height
    obj = bpy.data.objects.new(name, lamp)
    scene.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)

softbox('Long key', (2,-4,8), (0,0,1.7), 1250, (1,.89,.72), 7, 3)
softbox('Cool rim', (-4,2,5.3), (0,0,1.8), 1650, (.48,.76,1), 7, 2.5)
softbox('Face fill', (6,-4,2.6), (0,-1,2), 350, (.68,.86,1), 3, 4)
softbox('Tail edge', (.5,5.3,5.5), (0,1,1.5), 1000, (1,.69,.46), 3, 3)
camera = bpy.data.cameras.new('Portrait lens')
camera.type = 'ORTHO'
camera.ortho_scale = 8.65
shot = bpy.data.objects.new('Camera', camera)
scene.collection.objects.link(shot)
target = Vector((0,.69,1.62))
shot.location = target + Vector((10,-4.7,2.0))
aim(shot, target)
scene.camera = shot
scene.render.engine = 'CYCLES'
scene.cycles.samples = 28
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1600, 900
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 94
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = -.45
scene.render.filepath = str(output.resolve())
bpy.ops.render.render(write_still=True)
