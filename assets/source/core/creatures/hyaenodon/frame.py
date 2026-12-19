"""Rest frame and UV chart boundaries of the spotted hide."""
TARGET = 8380
VOXEL = .0048


def place(points):
    return points*2.0 + [0., 0., .17]


def chart(point, normal):
    x,y,z = point
    side = x > 0
    if z < -.57 and abs(x)<.087:
        return ('tail',side)
    if y < .37 and abs(z) > .17:
        if y < .032 and normal.z < -.2:
            return ('sole',side,z>0)
        return ('leg',side,z>0,abs(x)>(.16 if z>0 else .15))
    if z > .674:
        if y>.717 and z<.858 and abs(x)>.085:
            return ('ear',side,normal.y<0)
        if z>.905 and y<.629:
            return ('lips',side,y>.553)
        return ('head',side)
    return ('flank',side)


SLASH = (.105,.018,.177)
WOUNDS = [(-.43,.54),(-.18,.48),(.06,.52),(.35,.63)]


def markings(p,colour,ramp):
    import numpy as np
    x,y,z = p.T
    r = np.abs(x)
    red,green,blue = colour.T
    wave = .012*np.sin(19*z+13*r)+.008*np.cos(53*y+39*z)
    light = .33*red+.56*green+.11*blue
    spots = ramp(.414,.27,light)*ramp(.1,.17,y)*ramp(.65,.50,z)*ramp(.29,.39,y)
    mane = ramp(.687,.776,y+wave)*ramp(.2,.059,r)*ramp(-.22,.12,z)
    brush = np.maximum(mane,ramp(-.78,-.94,z))
    paws = ramp(.39,.19,y+wave)*ramp(.17,.30,np.abs(z))
    belly = ramp(.562,.40,y+.31*r+wave)*ramp(.41,.19,abs(z))
    belly = np.maximum(belly,ramp(.52,.64,light)*ramp(.76,.59,y))
    mask = ramp(.635,.883,z)*ramp(.68,.38,light)
    eyes = ramp(.06,.028,np.hypot(y-.710,z-.928))
    nose = ramp(1.038,1.103,z)*ramp(.50,.25,light)
    lips = ramp(.823,.94,z)*ramp(.652,.598,y)
    claws = ramp(.10,.06,y)*ramp(.27,.17,light)
    available = (1-eyes)*(1-nose)*(1-lips)*(1-claws)
    return available, [(4,mask,.74),(5,brush,.76),(3,paws,.73),(2,spots,.86),(1,belly,.7),(0,1,.74)]
