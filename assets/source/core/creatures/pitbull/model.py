"""Skin the placed sculpt, square the bind and share its atlas across ages."""
from pathlib import Path
import sys

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from load_body import load
from rig import armature, landmarks, square_face
from pup import puppy, puppy_joints
from skin import bind, straighten


def make(form):
    obj = load(HERE/'body.glb')
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    obj.name = 'Miami pit bull'
    obj.data.materials.clear()
    obj.data.materials.append(bpy.data.materials.get('pitbull') or bpy.data.materials.new('pitbull'))
    for p in obj.data.polygons:
        p.use_smooth = True
        p.material_index = 0
    raw = landmarks()
    sculpt = armature(raw,'Sculpt pose',turned=True)
    bind(obj,sculpt,raw,form=='pup')
    points = landmarks(square=True)
    square_face(raw,points)
    adult = armature(points,'Canine')
    straighten(obj,sculpt,adult)
    if form=='pup':
        for v in obj.data.vertices:
            v.co = puppy(v.co)
        points = puppy_joints(points)
        bpy.data.objects.remove(adult,do_unlink=True)
        adult = armature(points,'Canine')
    obj.parent = adult
    obj.modifiers.new('Canine skin','ARMATURE').object = adult
    adult['canine_form'] = form
    obj.data.update()
    return adult


if __name__=='__main__':
    make('adult')
