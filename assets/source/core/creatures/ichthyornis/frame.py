"""Separate the thin flight feathers and the two halves of the bill in the atlas."""
TARGET = 6570
VOXEL = .0031


def place(points):
    return points*1.6 + [0.,0.,-.05]


def chart(point,normal):
    x,y,z = point
    side = x>0
    if abs(x)>.092 and y>.149:
        return ('wing',side,normal.z>0)
    if z<-.183:
        return ('fan',normal.z>0)
    if y<.152:
        return ('leg',side,abs(x)>.071)
    if z>.171:
        return ('head',side,z>.205 and y<.291)
    if y>.319 and z<.11:
        return ('crest',side)
    return ('breast',side)


SLASH = (.048,.008,.069)
WOUNDS = [(-.129,.21),(-.028,.182),(.043,.23),(.097,.286)]


def markings(p,colour,ramp):
    import numpy as np
    x,y,z = p.T
    r = np.abs(x)
    red,green,blue = colour.T
    light = .3*red+.56*green+.14*blue
    orange = ramp(.03,.27,red-blue)
    wing = ramp(.087,.165,r)*ramp(.173,.214,y)
    crest = orange*ramp(.246,.32,y)*ramp(.153,.052,z)
    bill = ramp(.112,.192,z)*ramp(.365,.345,y)
    feet = ramp(.164,.101,y)*ramp(-.212,-.098,z)
    dark = ramp(.355,.163,light)*ramp(.21,.102,blue-red)
    tips = np.maximum(ramp(.706,.811,r),dark)*wing
    bars = ramp(.39,.63,light)
    sea = ramp(.036,.171,blue-red)*wing
    eyes = ramp(.043,.015,np.hypot(y-.356,z-.169))
    available = (1-eyes)*(1-dark*bill)*(1-dark*feet)
    fields = [(5,crest,.78),(4,np.maximum(bill,feet),.68),(3,tips,.68),(2,bars,.62),(1,sea,.76),(0,1,.71)]
    return available, fields
