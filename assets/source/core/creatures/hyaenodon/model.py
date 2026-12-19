"""Bind the spotted hide and bring the teeth back into occlusion."""
from pathlib import Path
import sys
import bpy
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp, turn, blender
from layout import BONES, LEGS


def weights(points):
    x,y,z = points.T
    r = abs(x)
    w = {}
    tail = ramp(-.49,-.652,z)*ramp(.13,.06,r)*ramp(.51,.58,y)
    tail = np.maximum(tail,ramp(-.589,-.637,z))
    remaining = 1-tail
    for i,centre in enumerate((-.699,-.863,-1.028)):
        distal = ramp(centre+.106,centre-.106,z)
        w[f'tail_{i+1}'] = tail*(1-distal)
        tail *= distal
    w['tail_4'] = tail
    for foot,(upper,lower,ankle,end) in LEGS.items():
        fore = foot.startswith('fore')
        side = x if foot.endswith('_l') else -x
        centre = .356 if fore else -.432
        leg = np.maximum(ramp(.263,.131,abs(z-centre))*ramp(.677,.325,y),
                         ramp(.315,.254,y)*(z>0 if fore else z<0))
        leg *= 1-ramp(.286,.46,y)*(1-ramp(.012,.169,side))
        leg *= (side>0)*remaining
        remaining -= leg
        elbow = ramp(.447,.25,y)
        wrist = ramp(.245,.139,y)
        paw = ramp(.097,.05,y)
        w[upper] = leg*(1-elbow)
        w[lower] = leg*elbow*(1-wrist)
        w[ankle] = leg*wrist*(1-paw)
        w[end] = leg*paw

    chest = ramp(-.44,-.165,z)
    neck = ramp(.215,.491,z)
    poll = ramp(.433,.687,z)
    head = ramp(.601,.792,z)
    ear = ramp(.690,.758,y)*ramp(.087,.127,r)*ramp(.856,.785,z)
    jaw = ramp(.761,.926,z)*ramp(.618,.530,y)
    w['pelvis'] = remaining*(1-chest)
    w['chest'] = remaining*chest*(1-neck)
    w['neck_1'] = remaining*chest*neck*(1-poll)
    w['neck_2'] = remaining*chest*neck*poll*(1-head)
    face = remaining*chest*neck*poll*head
    w['head'] = face*(1-jaw)*(1-ear)
    w['jaw'] = face*jaw
    w['ear_l'] = face*ear*(x>0)
    w['ear_r'] = face*ear*(x<=0)
    return w


make(__file__, BONES, weights)
body = bpy.data.objects['hyaenodon_body']
hinge = blender(BONES['jaw'][1])


def lock(vertex, joint):
    for group in list(vertex.groups):
        body.vertex_groups[group.group].remove([vertex.index])
    body.vertex_groups[joint].add([vertex.index],1,'REPLACE')


for v in body.data.vertices:
    x,back,y = v.co
    z = -back
    if y<.056:
        leg = 'fore' if z>0 else 'hind'
        lock(v, leg+'_foot_'+('l' if x>0 else 'r'))
    if z>.82 and y<.639:
        lower = y<.576-.21*(z-.92)
        if z>.93:
            lock(v,'jaw' if lower else 'head')
        if lower:
            v.co = hinge+turn(43*ramp(.813,.954,z)) @ (v.co-hinge)
            v.co.z += .019*ramp(.86,.93,z)*ramp(1.046,.959,z)
