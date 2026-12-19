"""Bind the remeshed HY horse and fit the lower lip to a neutral closed mouth."""
from pathlib import Path
import sys
import bpy
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp
from layout import BONES, LEGS


def weights(points):
    x,y,z = points.T
    r = abs(x)
    w = {}
    tail = ramp(-1.005,-1.319,z)*ramp(.273,.143,r)
    tail = np.maximum(tail,ramp(-1.13,-1.22,z)*ramp(1.72,1.44,y))
    remaining = 1-tail
    for i,(start,end) in enumerate(((1.79,1.405),(1.34,.89),(.88,.42))):
        lower = ramp(start,end,y)
        w[f'tail_{i+1}'] = tail*(1-lower)
        tail *= lower
    w['tail_4'] = tail

    for foot, names in LEGS.items():
        fore = foot.startswith('fore')
        side = x if foot.endswith('_l') else -x
        upper, lower, ankle, end = names
        h = 1.50 if fore else 1.55
        centre = .73 if fore else -.774
        leg = ramp(.55,.25,abs(z-centre))*ramp(h+.30,h-.18,y)
        leg *= 1-ramp(.89,1.38,y)*(1-ramp(.01,.32,side))
        leg *= (side>0)*remaining
        remaining -= leg
        elbow = ramp(1.34,.94,y) if fore else ramp(1.29,.88,y)
        wrist = ramp(.84,.566,y)
        hoof = ramp(.258,.11,y)
        w[upper] = leg*(1-elbow)
        w[lower] = leg*elbow*(1-wrist)
        w[ankle] = leg*wrist*(1-hoof)
        w[end] = leg*hoof

    chest = ramp(-.72,-.245,z)
    neck = ramp(.29,.97,z+.53*(y-1.865))
    poll = ramp(.695,1.21,z+.285*(y-1.85))
    head = ramp(1.105,1.396,z)
    jaw = ramp(1.34,1.70,z)*ramp(1.92,1.765,y+.345*(z-1.495))
    ear = ramp(2.18,2.294,y)*ramp(.06,.125,r)*ramp(1.22,1.348,z)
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
body = bpy.data.objects['equus_body']


def lock(vertex, joint):
    for group in list(vertex.groups):
        body.vertex_groups[group.group].remove([vertex.index])
    body.vertex_groups[joint].add([vertex.index],1,'REPLACE')


for v in body.data.vertices:
    x,back,y = v.co
    z = -back
    if y < .10:
        leg = 'fore' if z>0 else 'hind'
        lock(v, leg+'_foot_'+('l' if x>0 else 'r'))
    # Bind opposite sides of the tooth gap independently, even at the corners.
    if z>1.55 and y<1.88:
        lower = y < 1.747-.23*(z-1.756)
        if z>1.757:
            lock(v,'jaw' if lower else 'head')
        if lower:
            w = ramp(1.64,1.89,z)
            v.co.z += w*(.140+.057*(z-1.855))
            v.co.y -= .026*w
