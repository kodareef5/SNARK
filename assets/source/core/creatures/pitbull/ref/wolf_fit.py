"""Apply the adult pit bull's walking action unchanged to the wolf bind pose."""
import runpy
import sys
from pathlib import Path

import bpy

folder = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(folder))
from model import make

bpy.ops.wm.read_factory_settings(use_empty=True)
dog = make('adult')
runpy.run_path(str(folder / 'clips.py'), run_name='__main__')
wolf = make('wolf')
hierarchy = lambda rig: [(b.name, b.parent.name if b.parent else '') for b in rig.data.bones]
assert hierarchy(wolf) == hierarchy(dog)
wolf.animation_data_create()
walk = bpy.data.actions['walk']
wolf.animation_data.action = walk
wolf.animation_data.action_slot = walk.slots[0]
feet = [wolf.pose.bones[f'b_{side}{joint}02'] for side in ('Left','Right') for joint in ('Hand','Foot')]
tracks = [[] for _ in feet]
for frame in range(27):
    bpy.context.scene.frame_set(frame)
    for track,bone in zip(tracks,feet):
        track.append(tuple(bone.head))
for track in tracks:
    assert max(v[1] for v in track) - min(v[1] for v in track) > .12
    assert max(v[2] for v in track) - min(v[2] for v in track) > .03
    assert min(v[2] for v in track) > -.025
print('Wolf carries the adult walk on all four joined limbs.')
