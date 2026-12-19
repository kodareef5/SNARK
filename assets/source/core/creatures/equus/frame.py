"""A single scale keeps the withers and the hoof spacing in proportion."""
import numpy as np

TARGET = 11960


def place(points):
    return points * 3.30 + [0., 0., .020]


def chart(point, normal):
    x,y,z = point
    side = x > 0
    if z < -1.20 and abs(x)<.20:
        return ('tail',side)
    if y < 1.13 and abs(z) > .28:
        if y < .045 and normal.z < -.25:
            return ('sole',side,z>0)
        return ('leg',side,z>0,abs(x)>(.165 if z>0 else .30))
    if z > 1.12:
        if y>2.185 and z<1.5 and abs(x)>.076:
            return ('ear',side,normal.y<0)
        if z>1.59 and y<1.82:
            return ('lips',side,y>1.67)
        return ('head',side)
    if y>1.87 and z>0.:
        return ('mane',side)
    return ('flank',side)
