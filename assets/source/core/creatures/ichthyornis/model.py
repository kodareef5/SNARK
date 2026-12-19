"""Bind the overlapping primaries, webbed feet, tail fan and hinged bill."""
from pathlib import Path
import sys
import bpy
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp, turn
from rig import AT, BONES, SPAN


def weights(points):
    x,y,z = points.T
    r = abs(x)
    wing = ramp(.071,.128,r)*ramp(.149,.206,y)*ramp(-.201,-.156,z)
    leg = ramp(.167,.121,y)*ramp(.009,.037,r)*ramp(-.168,-.122,z)
    fan = ramp(-.108,-.226,z)*ramp(.117,.154,y)
    w = {}
    for s,side in [(1,'l'),(-1,'r')]:
        primary = wing*(s*x>0)
        previous = 'arm'
        for name,radius in list(SPAN.items())[1:]:
            distal = ramp(radius-.14,radius+.14,r)
            w[previous+'_'+side] = primary*(1-distal)
            primary *= distal
            previous = name
        w['tips_'+side] = primary
        limb = leg*(s*x>0)
        hock = ramp(.127,.081,y)
        foot = ramp(.059,.034,y)
        w['leg_'+side] = limb*(1-hock)
        w['hock_'+side] = limb*(hock-foot)
        w['toes_'+side] = limb*foot
    tail = fan*(1-wing)*(1-leg)
    tip = ramp(-.186,-.319,z)
    w['tail_1'] = tail*(1-tip)
    w['tail_2'] = tail*tip
    rest = (1-wing)*(1-leg)*(1-fan)
    chest = ramp(-.115,.009,z)
    neck = ramp(-.004,.089,z+.28*(y-.264))
    head = ramp(.043,.139,z+.50*(y-.304))
    crest = ramp(.369,.424,y)*ramp(.168,.084,z)
    jaw = ramp(.124,.179,z)*ramp(.335,.306,y+.117*(z-.154))
    face = rest*chest*neck*head
    w['pelvis'] = rest*(1-chest)
    w['chest'] = rest*chest*(1-neck)
    w['neck'] = rest*chest*neck*(1-head)
    w['head'] = face*(1-jaw)*(1-crest)
    w['jaw'] = face*jaw
    w['crest'] = face*crest
    return w


make(__file__,BONES,weights)
body = bpy.data.objects['ichthyornis_body']
for v in body.data.vertices:
    x,back,y = v.co
    z = -back
    if y<.028:
        v.co.z = max(0,y-.006)
    if z>.14 and y<.356:
        lower = y<.318-.126*(z-.173) and z<.319
        if z>.184:
            for group in list(v.groups):
                body.vertex_groups[group.group].remove([v.index])
            body.vertex_groups['jaw' if lower else 'head'].add([v.index],1,'REPLACE')
        if lower:
            hinge = AT['jaw']
            v.co = hinge+turn(35*ramp(.14,.201,z)) @ (v.co-hinge)
            v.co.y += .013*ramp(.274,.317,z)
            v.co.z = min(.334,v.co.z+.006*ramp(.16,.194,z))
